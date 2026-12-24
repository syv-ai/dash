import type { PermissionMode } from '@shared/types';
import {
  parseAutoCompactWindow,
  type LocalWorkspaceConfig,
  type WorkspaceConfig,
} from '@shared/workspaceConfig';
import type { TabChoices } from '@shared/sidebarTabs';
import { validateExtraArgs } from '@shared/extraArgs';
import { addDirProblem, normalizeAddDirs } from '@shared/addDirs';

/** The Project Settings form's values. */
export interface ConfigureValues {
  name: string;
  baseRef: string;
  permissionMode: PermissionMode;
  useWorktree: boolean;
  contextPrompt: string;
  /** Default for the New Task dialog's Dash access switch. */
  dashAccess: boolean;
  /** Every task's `--append-system-prompt` (session.appendSystemPrompt). */
  appendSystemPrompt: string;
}

/** Build form values from a loaded config and the project's name. An unset base
 *  ref stays empty, so a save leaves it to the detected default branch. */
export function configToValues(config: WorkspaceConfig | null, name: string): ConfigureValues {
  const td = config?.taskDefaults;
  return {
    name,
    baseRef: td?.baseRef ?? '',
    permissionMode: td?.permissionMode ?? 'auto',
    useWorktree: td?.useWorktree ?? true,
    contextPrompt: td?.contextPrompt ?? '',
    dashAccess: td?.dashAccess ?? false,
    appendSystemPrompt: config?.session?.appendSystemPrompt ?? '',
  };
}

/** Build the `.dash/config.json` payload from form values (name is persisted separately). */
export function valuesToConfig(value: ConfigureValues): WorkspaceConfig {
  const taskDefaults = {
    baseRef: value.baseRef.trim() || undefined,
    // Auto is the built-in default, so saving a config with no mode doesn't
    // write one into the committed file.
    permissionMode: value.permissionMode === 'auto' ? undefined : value.permissionMode,
    useWorktree: value.useWorktree,
    contextPrompt: value.contextPrompt.trim() || undefined,
    // Off is the built-in default, so only an opt-in is written.
    dashAccess: value.dashAccess || undefined,
  };
  const appendSystemPrompt = value.appendSystemPrompt.trim();
  return { taskDefaults, session: appendSystemPrompt ? { appendSystemPrompt } : undefined };
}

/** The personal, local-only settings (`.dash/config.local.json`) as the form edits them. */
export interface LocalValues {
  extraArgs: string;
  /** The draft, blank rows included. */
  addDirs: string[];
  /** As typed (`parseAutoCompactWindow`); empty leaves it to Claude Code's own settings. */
  autoCompactWindow: string;
  /** The task sidebar's tabs this project shows or hides. */
  sidebarTabs: TabChoices;
}

export function localToValues(config: LocalWorkspaceConfig): LocalValues {
  return {
    extraArgs: config.taskDefaults?.extraArgs ?? '',
    addDirs: config.taskDefaults?.addDirs ?? [],
    autoCompactWindow: config.session?.autoCompactWindow?.toString() ?? '',
    sidebarTabs: config.sidebarTabs ?? {},
  };
}

/** Every section. Empty fields are dropped (main removes their keys). */
function toLocalConfig(value: LocalValues) {
  const addDirs = normalizeAddDirs(value.addDirs);
  const compact = parseAutoCompactWindow(value.autoCompactWindow);
  return {
    taskDefaults: {
      extraArgs: value.extraArgs.trim() || undefined,
      addDirs: addDirs.length > 0 ? addDirs : undefined,
    },
    session: { autoCompactWindow: compact.ok ? compact.window : undefined },
    sidebarTabs: value.sidebarTabs,
  };
}

/**
 * The sections of `value` that differ from what the form loaded; {} for none.
 * Main leaves a section it isn't sent as it is, so what dashctl or the person
 * wrote to the file meanwhile stays.
 */
export function valuesToLocal(value: LocalValues, loaded: LocalValues): LocalWorkspaceConfig {
  const before = toLocalConfig(loaded);
  const after = toLocalConfig(value);
  const changed = (section: keyof typeof after) =>
    JSON.stringify(after[section]) !== JSON.stringify(before[section]);
  return {
    ...(changed('taskDefaults') && { taskDefaults: after.taskDefaults }),
    ...(changed('session') && { session: after.session }),
    ...(changed('sidebarTabs') && { sidebarTabs: after.sidebarTabs }),
  };
}

/** Whether the form can be saved: what a task could launch with. */
export function localValuesOk(value: LocalValues): boolean {
  return (
    validateExtraArgs(value.extraArgs).ok &&
    value.addDirs.every((d) => !addDirProblem(d)) &&
    parseAutoCompactWindow(value.autoCompactWindow).ok
  );
}
