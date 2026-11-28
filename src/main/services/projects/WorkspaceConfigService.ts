import * as fs from 'fs';
import * as path from 'path';
import { isPermissionMode } from '@shared/types';
import { normalizeAddDirs } from '@shared/addDirs';
import {
  LOCAL_ONLY_TASK_DEFAULTS,
  type LocalTaskDefaults,
  type WorkspaceConfig,
  type WorkspaceSessionConfig,
  type WorkspaceTaskDefaults,
} from '@shared/workspaceConfig';

const DASH_DIR = '.dash';
const CONFIG_FILE = 'config.json';
const LOCAL_CONFIG_FILE = 'config.local.json';

function readJson(filePath: string): unknown {
  if (!fs.existsSync(filePath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (err) {
    console.error(
      `[WorkspaceConfig] Failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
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
    console.error(`[WorkspaceConfig] ${source}: 'taskDefaults' must be an object`);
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

function parseSession(value: unknown, source: string): WorkspaceSessionConfig | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    console.error(`[WorkspaceConfig] ${source}: 'session' must be an object`);
    return undefined;
  }
  const obj = value as Record<string, unknown>;
  const result: WorkspaceSessionConfig = {};
  if (typeof obj.appendSystemPrompt === 'string' && obj.appendSystemPrompt.trim()) {
    result.appendSystemPrompt = obj.appendSystemPrompt.trim();
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** The local-only taskDefaults keys a shared config.json sets anyway. */
function localOnlyKeysIn(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return LOCAL_ONLY_TASK_DEFAULTS.filter((k) => k in value).map((k) => `taskDefaults.${k}`);
}

function parseBaseConfig(parsed: unknown, source: string): WorkspaceConfig | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const result: WorkspaceConfig = {};
  const taskDefaults = parseTaskDefaults(obj.taskDefaults, source, { local: false });
  if (taskDefaults) result.taskDefaults = taskDefaults;
  const session = parseSession(obj.session, source);
  if (session) result.session = session;
  const ignored = localOnlyKeysIn(obj.taskDefaults);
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
  return result;
}

/** `.dash/config.json` without the local overlay, for editors that write it back
 *  so a personal override never leaks into the shared file. */
export function loadSharedWorkspaceConfig(worktreePath: string): WorkspaceConfig | null {
  const configPath = path.join(worktreePath, DASH_DIR, CONFIG_FILE);
  const parsed = readJson(configPath);
  if (parsed === undefined) return null;
  return parseBaseConfig(parsed, configPath);
}

/** config.json with config.local.json over it; a missing config.json is an empty
 *  base (a local-only file still applies), a broken one or neither file gives null. */
export function loadWorkspaceConfig(worktreePath: string): WorkspaceConfig | null {
  const hasShared = fs.existsSync(path.join(worktreePath, DASH_DIR, CONFIG_FILE));
  const base = hasShared ? loadSharedWorkspaceConfig(worktreePath) : {};
  if (base === null) return null;
  const noOverlay = hasShared ? base : null;

  const localPath = path.join(worktreePath, DASH_DIR, LOCAL_CONFIG_FILE);
  const localParsed = readJson(localPath);
  if (localParsed === undefined) return noOverlay;
  if (!localParsed || typeof localParsed !== 'object' || Array.isArray(localParsed)) {
    return noOverlay;
  }

  return applyLocalOverlay(base, localParsed as Record<string, unknown>);
}

/** `.dash/config.local.json`'s local-only task defaults alone (Project settings' personal section). */
export function loadLocalTaskDefaults(projectPath: string): LocalTaskDefaults {
  const parsed = readJson(path.join(projectPath, DASH_DIR, LOCAL_CONFIG_FILE));
  const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  const all = parseTaskDefaults((obj as Record<string, unknown>).taskDefaults, LOCAL_CONFIG_FILE, {
    local: true,
  });
  const result: LocalTaskDefaults = {};
  if (all?.extraArgs !== undefined) result.extraArgs = all.extraArgs;
  if (all?.addDirs !== undefined) result.addDirs = all.addDirs;
  return result;
}

/** Set the local-only task defaults in `.dash/config.local.json`, keeping its
 *  other keys; an empty value removes its key. The caller keeps the file out of git. */
export function writeLocalTaskDefaults(projectPath: string, patch: LocalTaskDefaults): void {
  const dashDir = path.join(projectPath, DASH_DIR);
  const localPath = path.join(dashDir, LOCAL_CONFIG_FILE);
  const existing = readJson(localPath);
  const base: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const prev = base.taskDefaults;
  const defaults: Record<string, unknown> =
    prev && typeof prev === 'object' && !Array.isArray(prev)
      ? { ...(prev as Record<string, unknown>) }
      : {};
  const extraArgs = patch.extraArgs?.trim();
  if (extraArgs) defaults.extraArgs = extraArgs;
  else delete defaults.extraArgs;
  const addDirs = normalizeAddDirs(patch.addDirs);
  if (addDirs.length > 0) defaults.addDirs = addDirs;
  else delete defaults.addDirs;
  if (Object.keys(defaults).length > 0) base.taskDefaults = defaults;
  else delete base.taskDefaults;

  if (!fs.existsSync(dashDir)) fs.mkdirSync(dashDir, { recursive: true });
  fs.writeFileSync(localPath, JSON.stringify(base, null, 2) + '\n', 'utf-8');
}

/** Write `.dash/config.json`, keeping keys Dash doesn't model; only taskDefaults
 *  and session come from `config`, and `undefined` removes one. */
export function writeWorkspaceConfig(projectPath: string, config: WorkspaceConfig): void {
  const dashDir = path.join(projectPath, DASH_DIR);
  const configPath = path.join(dashDir, CONFIG_FILE);
  const existing = readJson(configPath);
  const base: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};

  const assign = (key: keyof WorkspaceConfig) => {
    if (config[key] === undefined) delete base[key];
    else base[key] = config[key];
  };
  assign('taskDefaults');
  assign('session');

  if (!fs.existsSync(dashDir)) fs.mkdirSync(dashDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(base, null, 2) + '\n', 'utf-8');
}
