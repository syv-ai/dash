import type { TabChoices } from './sidebarTabs';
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

/** How every task's session in the project launches, read at each start. */
export interface WorkspaceSessionConfig {
  /** Passed as `--append-system-prompt`. Claude Code records a conversation's
   *  prompt on its first request, so a change reaches a resumed session only
   *  after it compacts (cli-reference, "System prompt flags in resumed
   *  conversations"). */
  appendSystemPrompt?: string;
  /** Tokens at which Claude Code compacts a session; unset leaves it to the
   *  person's own Claude Code settings. Read from `config.local.json` only:
   *  how early to compact is each person's cost, not the team's. */
  autoCompactWindow?: number;
}

/** session keys only `config.local.json` may set. */
export const LOCAL_ONLY_SESSION = ['autoCompactWindow'] as const;
type LocalSessionConfig = Pick<WorkspaceSessionConfig, (typeof LOCAL_ONLY_SESSION)[number]>;

/** The smallest window Claude Code takes; it ignores a smaller one. It caps a
 *  large one at the model's own window, so there is no upper bound here. */
export const MIN_AUTO_COMPACT_WINDOW = 100_000;

export function isAutoCompactWindow(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= MIN_AUTO_COMPACT_WINDOW;
}

/**
 * A typed window (`200000`, `500k`, `1M`): empty text is no window of one's
 * own. A bare number is tokens, as in the settings file; `/autocompact` reads
 * 200 as 200k. Not ok for anything Claude Code would ignore.
 */
export function parseAutoCompactWindow(
  text: string,
): { ok: true; window: number | undefined } | { ok: false } {
  const typed = text.trim();
  if (!typed) return { ok: true, window: undefined };
  const match = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(typed);
  if (!match) return { ok: false };
  const unit = { '': 1, k: 1_000, m: 1_000_000 }[match[2]!.toLowerCase()]!;
  // Rounded for the float's own error (1.1M); a fraction of a token isn't one.
  const window = unit === 1 ? Number(match[1]) : Math.round(Number(match[1]) * unit);
  return isAutoCompactWindow(window) ? { ok: true, window } : { ok: false };
}

/** What only `.dash/config.local.json` may set, as Project settings' personal
 *  section edits it. */
export interface LocalWorkspaceConfig {
  taskDefaults?: LocalTaskDefaults;
  session?: LocalSessionConfig;
  /** The task sidebar's tabs shown or hidden in this project's tasks. */
  sidebarTabs?: TabChoices;
}

export interface WorkspaceConfig {
  taskDefaults?: WorkspaceTaskDefaults;
  session?: WorkspaceSessionConfig;
  /** Read from config.json only: local-only keys it sets, which were ignored
   *  (Project settings says so). Never written. */
  ignoredLocalOnlyKeys?: string[];
}
