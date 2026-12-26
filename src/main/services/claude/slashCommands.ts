import { promises as fs } from 'fs';
import * as path from 'path';
import type {
  AgentDefinition,
  SessionNames,
  SlashCommand,
  SlashCommandSource,
} from '@shared/slashCommands';
import { mainRepoRoot, type ClaudeHome } from './claudePaths';
import { readSettingsSources } from './claudeSettingsSources';
import { BUILTIN_AGENTS, BUILTIN_COMMANDS } from '@main/claudeContract/builtinCommands';
import { checkInstalledPlugins } from '@main/claudeContract/internalSchemas';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';

/*
 * The slash commands, skills and custom agents a project's sessions can use,
 * read where Claude Code finds them (code.claude.com/docs/en/skills,
 * /plugins-reference, /sub-agents):
 * skills at `<root>/skills/<name>/SKILL.md`, commands at
 * `<root>/commands/**\/*.md` (a subfolder namespaces: `frontend/x.md` is
 * `/frontend:x`), for the user (`~/.claude`), the project (`<repo>/.claude`)
 * and each enabled plugin (`/<plugin>:<name>`). Built-in ones are on no disk
 * (`builtinCommands`). A skill with `user-invocable: false` isn't either: Claude Code hides
 * it from its own `/` menu.
 */

/** The frontmatter fields the list reads, and the body after it. */
export interface Frontmatter {
  fields: Record<string, string>;
  body: string;
}

/**
 * YAML frontmatter as far as the list needs: top-level scalars, continued
 * lines and `|`/`>` blocks; lists and maps are skipped. Only when `---` is the
 * first line.
 */
export function parseFrontmatter(text: string): Frontmatter {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { fields: {}, body: text };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return { fields: {}, body: text };

  const fields: Record<string, string> = {};
  let key: string | null = null;
  let block: '|' | '>' | null = null;
  let parts: string[] = [];
  const flush = () => {
    if (key !== null) fields[key] = parts.join(block === '|' ? '\n' : ' ').trim();
    key = null;
    block = null;
    parts = [];
  };
  for (const line of lines.slice(1, end)) {
    const top = /^([A-Za-z_][\w-]*):(?:\s+(\S.*)?)?$/.exec(line);
    if (top) {
      flush();
      key = top[1]!;
      const value = (top[2] ?? '').trim();
      if (/^[|>][+-]?$/.test(value)) block = value[0] as '|' | '>';
      else if (value) parts.push(unquote(value));
    } else if (key !== null && /^\s/.test(line)) {
      parts.push(line.trim());
    } else {
      flush();
    }
  }
  flush();
  return { fields, body: lines.slice(end + 1).join('\n') };
}

function unquote(value: string): string {
  const q = value[0];
  if ((q === '"' || q === "'") && value.endsWith(q) && value.length > 1) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * One file's command, or null when it isn't listed. A skill's `name` wins over
 * `fallbackName`; the description falls back to the body's first line, as
 * Claude Code's does.
 */
export function commandFromFile(
  text: string,
  fallbackName: string,
  opts: { source: SlashCommandSource; kind: 'skill' | 'command'; prefix?: string },
): SlashCommand | null {
  const { fields, body } = parseFrontmatter(text);
  if (fields['user-invocable']?.toLowerCase() === 'false') return null;
  const own = opts.kind === 'skill' ? fields.name?.trim() : undefined;
  const name = `${opts.prefix ?? ''}${own || fallbackName}`;
  const firstLine = body
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .find((l) => l.length > 0);
  const hint = fields['argument-hint']?.trim();
  return {
    name,
    description: fields.description?.trim() || firstLine || '',
    ...(hint ? { argumentHint: hint } : {}),
    source: opts.source,
  };
}

async function readText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function readJson(file: string): Promise<unknown> {
  const text = await readText(file);
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function dirEntries(dir: string) {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function skillsIn(
  dir: string,
  source: SlashCommandSource,
  prefix?: string,
): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  for (const entry of await dirEntries(dir)) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const text = await readText(path.join(dir, entry.name, 'SKILL.md'));
    if (text === null) continue;
    const cmd = commandFromFile(text, entry.name, { source, kind: 'skill', prefix });
    if (cmd) out.push(cmd);
  }
  return out;
}

async function commandsIn(
  dir: string,
  source: SlashCommandSource,
  prefix?: string,
  namespace: string[] = [],
): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  for (const entry of await dirEntries(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await commandsIn(full, source, prefix, [...namespace, entry.name])));
    } else if (entry.name.endsWith('.md')) {
      const text = await readText(full);
      if (text === null) continue;
      const name = [...namespace, entry.name.slice(0, -'.md'.length)].join(':');
      const cmd = commandFromFile(text, name, { source, kind: 'command', prefix });
      if (cmd) out.push(cmd);
    }
  }
  return out;
}

function enabledPluginsOf(settings: unknown): Record<string, boolean> {
  const value = (settings as { enabledPlugins?: unknown } | undefined)?.enabledPlugins;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'),
  );
}

interface PluginInstall {
  scope: string;
  installPath: string;
  projectPath?: string;
}

/**
 * The enabled plugins with an install for one of `folders` (a session's folder,
 * and the main checkout of its worktree) or a user-scoped one.
 */
export function enabledPluginRoots(
  installed: Record<string, PluginInstall[]>,
  enabled: Record<string, boolean>,
  folders: readonly string[],
): [string, string][] {
  const roots: [string, string][] = [];
  for (const [key, on] of Object.entries(enabled)) {
    if (!on) continue;
    const installs = installed[key] ?? [];
    const install =
      installs.find((i) => i.projectPath !== undefined && folders.includes(i.projectPath)) ??
      installs.find((i) => i.scope === 'user');
    if (install) roots.push([key.split('@')[0]!, install.installPath]);
  }
  return roots;
}

function pluginsDir(home: ClaudeHome): string {
  return process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(home.configDir(), 'plugins');
}

async function pluginRootsFor(home: ClaudeHome, projectPath: string): Promise<[string, string][]> {
  const raw = await readJson(path.join(pluginsDir(home), 'installed_plugins.json'));
  if (raw === undefined) return [];
  reportFindings('installed-plugins', checkInstalledPlugins(raw), claudeVersionFor());
  const plugins = (raw as { plugins?: unknown }).plugins;
  if (!plugins || typeof plugins !== 'object') return [];
  const installed: Record<string, PluginInstall[]> = {};
  for (const [key, list] of Object.entries(plugins)) {
    if (!Array.isArray(list)) continue;
    installed[key] = list.filter(
      (i): i is PluginInstall =>
        !!i && typeof i.scope === 'string' && typeof i.installPath === 'string',
    );
  }
  const sources = await readSettingsSources(home, projectPath);
  // The later wins, and the admin's word over all.
  const isManaged = ({ scope }: { scope: string }) => scope === 'managed';
  const inOrder = [...sources.filter((s) => !isManaged(s)), ...sources.filter(isManaged)];
  const enabled = Object.assign({}, ...inOrder.map((s) => enabledPluginsOf(s.settings))) as Record<
    string,
    boolean
  >;
  const main = await mainRepoRoot(projectPath);
  return enabledPluginRoots(installed, enabled, main ? [projectPath, main] : [projectPath]);
}

async function pluginCommands(
  home: ClaudeHome,
  projectPath: string,
  pluginDirs: readonly string[],
): Promise<SlashCommand[]> {
  const roots = await Promise.all([
    pluginRootsFor(home, projectPath),
    pluginDirRoots(projectPath, pluginDirs),
  ]);
  const lists = await Promise.all(
    roots
      .flat()
      .map(async ([name, root]) => [
        ...(await skillsIn(path.join(root, 'skills'), 'plugin', `${name}:`)),
        ...(await commandsIn(path.join(root, 'commands'), 'plugin', `${name}:`)),
      ]),
  );
  return lists.flat();
}

/**
 * The slash commands and skills on disk that a session of `home` in `projectPath` can run, by name.
 * On a name clash the user's wins over the project's, and a skill over a
 * command (the docs' precedence).
 */
export async function listSlashCommands(
  home: ClaudeHome,
  projectPath: string,
  pluginDirs: readonly string[] = [],
): Promise<SlashCommand[]> {
  const user = home.configDir();
  const project = path.join(projectPath, '.claude');
  const lists = await Promise.all([
    skillsIn(path.join(user, 'skills'), 'user'),
    skillsIn(path.join(project, 'skills'), 'project'),
    commandsIn(path.join(user, 'commands'), 'user'),
    commandsIn(path.join(project, 'commands'), 'project'),
    pluginCommands(home, projectPath, pluginDirs),
  ]);
  const byName = new Map<string, SlashCommand>();
  for (const cmd of lists.flat()) if (!byName.has(cmd.name)) byName.set(cmd.name, cmd);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ── Agents ──────────────────────────────────────────────────

/**
 * One agent file, or null when Claude Code wouldn't load it: a user or project
 * file needs a `name` without `:`; a plugin's falls back to its file name and
 * is scoped by plugin and folders (`my-plugin:review:security`; sub-agents
 * docs, 2026-11-27).
 */
export function agentFromFile(
  text: string,
  fileName: string,
  opts: { source: SlashCommandSource; scope?: string[] },
): AgentDefinition | null {
  const { fields } = parseFrontmatter(text);
  const own = fields.name?.trim();
  if (opts.source === 'plugin') {
    const name = [...(opts.scope ?? []), own || fileName].join(':');
    return { name, description: fields.description?.trim() ?? '', source: 'plugin' };
  }
  if (!own || own.includes(':')) return null;
  return { name: own, description: fields.description?.trim() ?? '', source: opts.source };
}

/** Every agent file under `dir`, folders included (Claude Code scans them recursively). */
async function agentsIn(
  dir: string,
  source: SlashCommandSource,
  scope?: string[],
): Promise<AgentDefinition[]> {
  const out: AgentDefinition[] = [];
  for (const entry of await dirEntries(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // A plugin's folders are part of the name; a user's or project's aren't.
      out.push(...(await agentsIn(full, source, scope && [...scope, entry.name])));
    } else if (entry.name.endsWith('.md')) {
      const text = await readText(full);
      if (text === null) continue;
      const agent = agentFromFile(text, entry.name.slice(0, -'.md'.length), { source, scope });
      if (agent) out.push(agent);
    }
  }
  return out;
}

/**
 * One plugin's agents: its `agents/` folder plus what its manifest's `agents`
 * names (a path or a list, relative to the root; custom paths add to the
 * default folder, plugins-reference).
 */
async function pluginAgents(plugin: string, root: string): Promise<AgentDefinition[]> {
  const manifest = await readJson(path.join(root, '.claude-plugin', 'plugin.json'));
  const listed = (manifest as { agents?: unknown } | undefined)?.agents;
  const extra = (Array.isArray(listed) ? listed : [listed]).filter(
    (p): p is string => typeof p === 'string',
  );
  const lists = await Promise.all([
    agentsIn(path.join(root, 'agents'), 'plugin', [plugin]),
    ...extra.map(async (rel) => {
      const full = path.resolve(root, rel);
      // Only inside the plugin: a manifest can't point Dash elsewhere.
      if (full !== root && !full.startsWith(root + path.sep)) return [];
      if (full.endsWith('.md')) {
        const text = await readText(full);
        const agent =
          text === null
            ? null
            : agentFromFile(text, path.basename(full, '.md'), {
                source: 'plugin',
                scope: [plugin],
              });
        return agent ? [agent] : [];
      }
      return agentsIn(full, 'plugin', [plugin]);
    }),
  ]);
  return lists.flat();
}

/**
 * The `--plugin-dir` plugins, named by their manifest (a folder without one is
 * left out); a relative folder is the project's (`~` isn't expanded, so
 * validateExtraArgs refuses it).
 */
async function pluginDirRoots(
  projectPath: string,
  pluginDirs: readonly string[],
): Promise<[string, string][]> {
  const roots = await Promise.all(
    pluginDirs.map(async (dir): Promise<[string, string] | null> => {
      const root = path.resolve(projectPath, dir);
      const manifest = await readJson(path.join(root, '.claude-plugin', 'plugin.json'));
      const name = (manifest as { name?: unknown } | undefined)?.name;
      return typeof name === 'string' && name.trim() ? [name.trim(), root] : null;
    }),
  );
  return roots.filter((r): r is [string, string] => r !== null);
}

/**
 * The custom agents a session of `home` in `projectPath` can run as (`--agent`). On a
 * clash the project's wins over the user's, both over a plugin's (the docs'
 * priority); built-in, managed and `--agents` ones aren't listed.
 */
export async function listAgents(
  home: ClaudeHome,
  projectPath: string,
  pluginDirs: readonly string[] = [],
): Promise<AgentDefinition[]> {
  const pluginLists = async (roots: [string, string][]) =>
    (await Promise.all(roots.map(([name, root]) => pluginAgents(name, root)))).flat();
  const lists = await Promise.all([
    agentsIn(path.join(projectPath, '.claude', 'agents'), 'project'),
    agentsIn(path.join(home.configDir(), 'agents'), 'user'),
    pluginRootsFor(home, projectPath).then(pluginLists),
    pluginDirRoots(projectPath, pluginDirs).then(pluginLists),
  ]);
  const byName = new Map<string, AgentDefinition>();
  for (const agent of lists.flat()) if (!byName.has(agent.name)) byName.set(agent.name, agent);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ── A session's names ───────────────────────────────────────

/** `own` and those of Claude Code's `builtin` that no own one replaces, by name. */
function withBuiltin<T extends { name: string }>(own: T[], builtin: readonly T[]): T[] {
  const taken = new Set(own.map(({ name }) => name));
  return [...own, ...builtin.filter(({ name }) => !taken.has(name))].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

/** What the session itself says it has, in the menu's words: its own for a bundled skill are written for Claude, and long. */
function inMenuWords(listed: readonly SlashCommand[]): SlashCommand[] {
  const builtin = new Map(BUILTIN_COMMANDS.map((command) => [command.name, command]));
  return listed
    .map((command) => (command.source === 'builtin' && builtin.get(command.name)) || command)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What `/` and `@` can name in a session of `home` in `folder`: the one source of the
 * message box's lists. `told` is what the session said it has (`claude-mod`).
 * Without that, what is on disk and what most sessions have: a server's prompts
 * and what a mod adds are missing then, and one of Claude Code's own may be
 * listed that this session lacks.
 */
export async function listSessionNames(
  home: ClaudeHome,
  folder: string,
  pluginDirs: readonly string[] = [],
  told: readonly SlashCommand[] | null = null,
): Promise<SessionNames> {
  const [commands, agents] = await Promise.all([
    told
      ? inMenuWords(told)
      : listSlashCommands(home, folder, pluginDirs).then((own) =>
          withBuiltin(own, BUILTIN_COMMANDS),
        ),
    listAgents(home, folder, pluginDirs),
  ]);
  return {
    commands,
    agents: withBuiltin(agents, BUILTIN_AGENTS),
  };
}
