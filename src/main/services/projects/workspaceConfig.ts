import * as fs from 'fs';
import * as path from 'path';
import { IpcError } from '@main/utils/errors';
import { ensureGitExcluded, LOCAL_CONFIG_EXCLUDE_ENTRY } from '@main/services/git';
import { caught } from '@shared/caught';
import { isPermissionMode } from '@shared/types';
import { normalizeAddDirs } from '@shared/addDirs';
import { HIDEABLE_TABS, parseTabChoices } from '@shared/sidebarTabs';
import {
  isAutoCompactWindow,
  LOCAL_ONLY_SESSION,
  LOCAL_ONLY_TASK_DEFAULTS,
  MIN_AUTO_COMPACT_WINDOW,
  type LocalTaskDefaults,
  type LocalWorkspaceConfig,
  type WorkspaceConfig,
  type WorkspaceSessionConfig,
  type WorkspaceTaskDefaults,
} from '@shared/workspaceConfig';

const DASH_DIR = '.dash';
const CONFIG_FILE = 'config.json';
const LOCAL_CONFIG_FILE = 'config.local.json';

/**
 * `.dash/<file>`'s JSON object, or undefined when there is none (or it is
 * empty). A file that can't be read or isn't a JSON object throws: an editor
 * that read it as empty would save its defaults over what the person wrote.
 */
function readObject(projectPath: string, file: string): Record<string, unknown> | undefined {
  const filePath = path.join(projectPath, DASH_DIR, file);
  if (!fs.existsSync(filePath)) return undefined;
  const name = `${DASH_DIR}/${file}`;
  let parsed: unknown;
  try {
    const text = fs.readFileSync(filePath, 'utf-8');
    if (!text.trim()) return undefined;
    parsed = JSON.parse(text);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new IpcError(`${name} can't be read as JSON (${why}).`, 'VALIDATION');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new IpcError(`${name} isn't a JSON object.`, 'VALIDATION');
  }
  return parsed as Record<string, unknown>;
}

/** `readObject` for a reader that carries on without the file: logged, undefined. */
function readObjectOrSkip(projectPath: string, file: string): Record<string, unknown> | undefined {
  try {
    return readObject(projectPath, file);
  } catch (err) {
    caught('workspaceConfig.read', err, projectPath);
    return undefined;
  }
}

function parseTaskDefaults(
  value: unknown,
  source: string,
  opts: { local: boolean },
): WorkspaceTaskDefaults | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    console.info(`[WorkspaceConfig] ${source}: 'taskDefaults' must be an object`);
    return undefined;
  }
  const obj = value as Record<string, unknown>;
  const result: WorkspaceTaskDefaults = {};
  if (typeof obj.baseRef === 'string' && obj.baseRef.trim()) result.baseRef = obj.baseRef.trim();
  if (isPermissionMode(obj.permissionMode)) result.permissionMode = obj.permissionMode;
  if (typeof obj.useWorktree === 'boolean') result.useWorktree = obj.useWorktree;
  if (typeof obj.contextPrompt === 'string') result.contextPrompt = obj.contextPrompt;
  if (typeof obj.dashAccess === 'boolean') result.dashAccess = obj.dashAccess;
  if (opts.local && typeof obj.extraArgs === 'string' && obj.extraArgs.trim()) {
    result.extraArgs = obj.extraArgs.trim();
  }
  if (opts.local && Array.isArray(obj.addDirs)) {
    const dirs = normalizeAddDirs(obj.addDirs.filter((d): d is string => typeof d === 'string'));
    if (dirs.length > 0) result.addDirs = dirs;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function parseSession(
  value: unknown,
  source: string,
  opts: { local: boolean },
): WorkspaceSessionConfig | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    console.info(`[WorkspaceConfig] ${source}: 'session' must be an object`);
    return undefined;
  }
  const obj = value as Record<string, unknown>;
  const result: WorkspaceSessionConfig = {};
  if (opts.local) {
    if (isAutoCompactWindow(obj.autoCompactWindow)) {
      result.autoCompactWindow = obj.autoCompactWindow;
    } else if (obj.autoCompactWindow !== undefined) {
      console.info(
        `[WorkspaceConfig] ${source}: 'session.autoCompactWindow' must be a whole number of ${MIN_AUTO_COMPACT_WINDOW} or more`,
      );
    }
  } else if (typeof obj.appendSystemPrompt === 'string' && obj.appendSystemPrompt.trim()) {
    result.appendSystemPrompt = obj.appendSystemPrompt.trim();
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** The local-only keys a shared config.json's section sets anyway. */
function localOnlyKeysIn(
  obj: Record<string, unknown>,
  section: 'taskDefaults' | 'session',
  keys: readonly string[],
): string[] {
  const value = obj[section];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return keys.filter((k) => k in value).map((k) => `${section}.${k}`);
}

function parseBaseConfig(obj: Record<string, unknown>, source: string): WorkspaceConfig {
  const result: WorkspaceConfig = {};
  const taskDefaults = parseTaskDefaults(obj.taskDefaults, source, { local: false });
  if (taskDefaults) result.taskDefaults = taskDefaults;
  const session = parseSession(obj.session, source, { local: false });
  if (session) result.session = session;
  const ignored = [
    ...localOnlyKeysIn(obj, 'taskDefaults', LOCAL_ONLY_TASK_DEFAULTS),
    ...localOnlyKeysIn(obj, 'session', LOCAL_ONLY_SESSION),
    ...('sidebarTabs' in obj ? ['sidebarTabs'] : []),
  ];
  if (ignored.length > 0) result.ignoredLocalOnlyKeys = ignored;
  return result;
}

function applyLocalOverlay(
  base: WorkspaceConfig,
  overlay: Record<string, unknown>,
): WorkspaceConfig {
  const result: WorkspaceConfig = { ...base };
  // Local taskDefaults win key by key, so a personal override of one default
  // (e.g. dashAccess) keeps the shared rest.
  const localDefaults = parseTaskDefaults(overlay.taskDefaults, LOCAL_CONFIG_FILE, {
    local: true,
  });
  if (localDefaults) result.taskDefaults = { ...base.taskDefaults, ...localDefaults };
  const localSession = parseSession(overlay.session, LOCAL_CONFIG_FILE, { local: true });
  if (localSession) result.session = { ...base.session, ...localSession };
  return result;
}

/** `.dash/config.json` without the local overlay, for editors that write it back
 *  so a personal override never leaks into the shared file; null when there is
 *  none. Throws for a file that isn't a JSON object (`readObject`). */
export function loadSharedWorkspaceConfig(worktreePath: string): WorkspaceConfig | null {
  const obj = readObject(worktreePath, CONFIG_FILE);
  return obj ? parseBaseConfig(obj, path.join(worktreePath, DASH_DIR, CONFIG_FILE)) : null;
}

/** config.json with config.local.json over it; a missing config.json is an empty
 *  base (a local-only file still applies), a broken one or neither file gives null. */
export function loadWorkspaceConfig(worktreePath: string): WorkspaceConfig | null {
  const hasShared = fs.existsSync(path.join(worktreePath, DASH_DIR, CONFIG_FILE));
  const shared = readObjectOrSkip(worktreePath, CONFIG_FILE);
  if (hasShared && !shared) return null;
  const base = shared
    ? parseBaseConfig(shared, path.join(worktreePath, DASH_DIR, CONFIG_FILE))
    : {};
  const overlay = readObjectOrSkip(worktreePath, LOCAL_CONFIG_FILE);
  if (!overlay) return shared ? base : null;
  return applyLocalOverlay(base, overlay);
}

/** `.dash/config.local.json`'s local-only keys alone (Project settings'
 *  personal section). Throws for a file that isn't a JSON object (`readObject`). */
export function loadLocalConfig(projectPath: string): LocalWorkspaceConfig {
  const obj = readObject(projectPath, LOCAL_CONFIG_FILE) ?? {};
  const all = parseTaskDefaults(obj.taskDefaults, LOCAL_CONFIG_FILE, { local: true });
  const taskDefaults: LocalTaskDefaults = {};
  if (all?.extraArgs !== undefined) taskDefaults.extraArgs = all.extraArgs;
  if (all?.addDirs !== undefined) taskDefaults.addDirs = all.addDirs;
  const session = parseSession(obj.session, LOCAL_CONFIG_FILE, { local: true });
  const sidebarTabs = parseTabChoices(obj.sidebarTabs);
  return {
    ...(Object.keys(taskDefaults).length > 0 && { taskDefaults }),
    ...(session && { session }),
    ...(Object.keys(sidebarTabs).length > 0 && { sidebarTabs }),
  };
}

/** `file`'s section with `values` set in it, an undefined one removed; the
 *  section goes when nothing is left in it. */
function setInSection(
  file: Record<string, unknown>,
  section: keyof LocalWorkspaceConfig,
  values: Record<string, unknown>,
): void {
  const prev = file[section];
  const next: Record<string, unknown> = {
    ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {}),
    ...values,
  };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  if (Object.keys(next).length > 0) file[section] = next;
  else delete file[section];
}

/**
 * Set local-only keys in `.dash/config.local.json`, keeping the file's other
 * keys. A section given is set whole (a local-only key it leaves out, or an
 * empty value, is removed); one left out stays as it is. Dash keeps the file
 * out of git: it is the person's own. Throws, writing nothing, over a file
 * that isn't a JSON object.
 */
export async function saveLocalConfig(
  projectPath: string,
  config: LocalWorkspaceConfig,
): Promise<void> {
  const base = { ...readObject(projectPath, LOCAL_CONFIG_FILE) };
  if (config.taskDefaults) {
    const addDirs = normalizeAddDirs(config.taskDefaults.addDirs);
    setInSection(base, 'taskDefaults', {
      extraArgs: config.taskDefaults.extraArgs?.trim() || undefined,
      addDirs: addDirs.length > 0 ? addDirs : undefined,
    });
  }
  if (config.session) {
    setInSection(base, 'session', { autoCompactWindow: config.session.autoCompactWindow });
  }
  if (config.sidebarTabs) {
    const { sidebarTabs } = config;
    setInSection(
      base,
      'sidebarTabs',
      Object.fromEntries(HIDEABLE_TABS.map((tab) => [tab, sidebarTabs[tab]])),
    );
  }

  const dashDir = path.join(projectPath, DASH_DIR);
  if (!fs.existsSync(dashDir)) fs.mkdirSync(dashDir, { recursive: true });
  const localPath = path.join(dashDir, LOCAL_CONFIG_FILE);
  fs.writeFileSync(localPath, JSON.stringify(base, null, 2) + '\n', 'utf-8');
  // Best effort: a folder that isn't a repository has nothing to commit it to.
  await ensureGitExcluded(projectPath, LOCAL_CONFIG_EXCLUDE_ENTRY).catch((err: unknown) =>
    caught('workspaceConfig.exclude', err),
  );
}

/** Write `.dash/config.json`, keeping keys Dash doesn't model; only taskDefaults
 *  and session come from `config`, and `undefined` removes one. Throws, writing
 *  nothing, over a file that isn't a JSON object. */
export function writeWorkspaceConfig(projectPath: string, config: WorkspaceConfig): void {
  const dashDir = path.join(projectPath, DASH_DIR);
  const configPath = path.join(dashDir, CONFIG_FILE);
  const base: Record<string, unknown> = { ...readObject(projectPath, CONFIG_FILE) };

  const assign = (key: keyof WorkspaceConfig) => {
    if (config[key] === undefined) delete base[key];
    else base[key] = config[key];
  };
  assign('taskDefaults');
  assign('session');

  if (!fs.existsSync(dashDir)) fs.mkdirSync(dashDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(base, null, 2) + '\n', 'utf-8');
}
