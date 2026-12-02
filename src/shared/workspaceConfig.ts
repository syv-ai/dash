import type { PermissionMode } from './types';

/*
 * A project's workspace config (`.dash/config.json`, overlaid by
 * `config.local.json`): what main reads and writes (`services/projects/workspaceConfig.ts`)
 * and the Project Settings form edits.
 */

export interface WorkspaceTaskDefaults {
  baseRef?: string;
  permissionMode?: PermissionMode;
  useWorktree?: boolean;
  contextPrompt?: string;
  /** Default for a new task's Dash access (dashctl, the control API). */
  dashAccess?: boolean;
  /** Default extra `claude` flags for a new task. Read from
   *  `config.local.json` only, so a cloned repo can't plant flags. */
  extraArgs?: string;
  /** Default `--add-dir` folders for a new task (full paths, so this
   *  machine's): `config.local.json` only, as for extraArgs. */
  addDirs?: string[];
}

/** taskDefaults keys only `config.local.json` may set. */
export const LOCAL_ONLY_TASK_DEFAULTS = ['extraArgs', 'addDirs'] as const;
export type LocalTaskDefaults = Pick<
  WorkspaceTaskDefaults,
  (typeof LOCAL_ONLY_TASK_DEFAULTS)[number]
>;

/** How every task's session in the project launches, read at each dispatch. */
export interface WorkspaceSessionConfig {
  /** Passed as `--append-system-prompt`. Claude Code records a conversation's
   *  prompt on its first request, so a change reaches a resumed session only
   *  after it compacts (cli-reference, "System prompt flags in resumed
   *  conversations"). */
  appendSystemPrompt?: string;
}

export interface WorkspaceConfig {
  taskDefaults?: WorkspaceTaskDefaults;
  session?: WorkspaceSessionConfig;
  /** Read from config.json only: local-only keys it sets, which were ignored
   *  (Project settings says so). Never written. */
  ignoredLocalOnlyKeys?: string[];
}
