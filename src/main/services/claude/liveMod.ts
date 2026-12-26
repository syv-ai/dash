import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { caught, caughtAs } from '@shared/caught';
import { isClaudeVersionAtLeast } from './claudeCli';
import type { ClaudeHome } from './claudePaths';
import { readOrganizationPolicies, record } from './claudeSettingsSources';
import { getHookPortFilePath } from './HookServer';
import { liveModToken } from './liveModToken';

/**
 * The mod Dash loads into a session it shows as a conversation (`claude-mod/`),
 * which posts the reply Claude is writing and the subagents that run to the
 * hook server. Without it a conversation shows each message once it is
 * recorded, so where it can't load nothing is said.
 */

const FILES = ['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.mjs'];
/** From this file's place in `dist/main`, in a checkout and in the packaged app alike. */
const SHIPPED = path.join(__dirname, '..', '..', '..', '..', '..', 'claude-mod');
const DIRS_VARIABLE = 'CLAUDE_CODE_PLUGIN_DIRS';

/**
 * By account, the mod's folder and the folders the person loads there
 * themselves; none while the mod can't load in it.
 */
const loadable = new Map<ClaudeHome['id'], { mod: string; others: string | undefined }>();

/**
 * Copy the mod out of the app: Claude Code can't read inside an asar archive,
 * and it writes type files into a mod's folder. A session that runs loads a
 * file that changed by itself, so one with the same text is left alone.
 */
async function install(shipped: string, to: string): Promise<void> {
  for (const file of FILES) {
    const text = await fs.promises.readFile(path.join(shipped, file), 'utf8');
    const target = path.join(to, file);
    const held = await fs.promises.readFile(target, 'utf8').catch(caughtAs('liveMod.held', null));
    if (held === text) continue;
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, text);
  }
}

/**
 * Whether an organization keeps such mods out. With `disableSideloadFlags`
 * Claude Code exits as it starts when it is given a plugin folder (seen on
 * 2.1.358), and with `allowManagedModsOnly` it says in the session that it
 * refused one.
 */
function barsMods(policy: unknown): boolean {
  const settings = record(policy);
  const guard = record(record(settings?.pluginConfigs)?.['cc-plugin-sec-default@builtin']);
  return (
    settings?.disableSideloadFlags === true || record(guard?.options)?.allowManagedModsOnly === true
  );
}

/** The folders the person's own settings in `home` load: a task's settings file outranks theirs. */
async function ownPluginDirs(home: ClaudeHome): Promise<string | undefined> {
  try {
    const settings = JSON.parse(await fs.promises.readFile(home.userSettingsFile(), 'utf8'));
    const dirs = record(record(settings)?.env)?.[DIRS_VARIABLE];
    if (typeof dirs === 'string') return dirs;
  } catch (err) {
    caught('liveMod.ownPluginDirs', err);
  }
  return process.env[DIRS_VARIABLE];
}

/**
 * Put the mod in place and find out whether a session of `home` may load it,
 * before a session's settings are written. Not where that can't be told: a
 * session that won't start is worse than one that doesn't stream.
 */
export async function prepareLiveMod(home: ClaudeHome, shipped = SHIPPED): Promise<void> {
  try {
    // The first version with mods on for everyone.
    if (
      !isClaudeVersionAtLeast(2, 1, 286) ||
      (await readOrganizationPolicies(home)).some(barsMods)
    ) {
      loadable.delete(home.id);
      return;
    }
    const mod = path.join(app.getPath('userData'), 'claude-mod');
    await install(shipped, mod);
    loadable.set(home.id, { mod, others: await ownPluginDirs(home) });
  } catch (err) {
    loadable.delete(home.id);
    caught('liveMod.prepare', err, 'conversations show each message once it is whole');
  }
}

/** What the env of a session of `home` needs to load the mod and reach Dash, over the env it has; none where it can't load. */
export function liveModEnv(
  home: ClaudeHome,
  taskId: string,
  sessionEnv: Readonly<Record<string, string>>,
): Record<string, string> {
  const loads = loadable.get(home.id);
  if (!loads) return {};
  const others = sessionEnv[DIRS_VARIABLE] ?? loads.others;
  return {
    [DIRS_VARIABLE]: [loads.mod, others].filter(Boolean).join(path.delimiter),
    // Read when it posts, as the hooks do: the port is another after each launch.
    DASH_LIVE_PORT_FILE: getHookPortFilePath(),
    DASH_LIVE_TASK: taskId,
    DASH_LIVE_TOKEN: liveModToken(taskId),
  };
}
