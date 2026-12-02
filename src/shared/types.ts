import type { TaskEffort } from './effort';
import type { FixPage } from './fixPages';
import type { AzureDevOpsWorkItemRef } from './ado';

export interface Project {
  id: string;
  name: string;
  path: string;
  isGitRepo: boolean;
  gitRemote: string | null;
  gitBranch: string | null;
  baseRef: string | null;
  /** Set while archived: out of the project list, its task sessions asleep. */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LinkedGithubIssue {
  provider: 'github';
  id: number;
  title: string;
  url: string;
  labels?: string[];
  body?: string;
}

export interface LinkedAdoWorkItem {
  provider: 'ado';
  id: number;
  title: string;
  url: string;
  type: string;
  state: string;
  tags?: string[];
  description?: string;
  acceptanceCriteria?: string;
  parents?: AzureDevOpsWorkItemRef[];
}

export type LinkedItem = LinkedGithubIssue | LinkedAdoWorkItem;

/**
 * Permission strategy passed to Claude CLI when a task PTY is spawned.
 * - `default`: prompt for every tool use (--permission-mode default)
 * - `acceptEdits`: auto-accept file edits, still prompt for shell (--permission-mode acceptEdits)
 * - `auto`: Claude Code's auto mode, a classifier approves safe actions (--permission-mode auto)
 * - `bypassPermissions`: skip all permission prompts (--dangerously-skip-permissions)
 */
export const PERMISSION_MODES = ['default', 'acceptEdits', 'auto', 'bypassPermissions'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

export function isPermissionMode(value: unknown): value is PermissionMode {
  return PERMISSION_MODES.includes(value as PermissionMode);
}

/**
 * The mode a running session reports in its hook payloads (`permission_mode`,
 * hooks reference "Common input fields"): Dash's modes plus the two a session
 * can be in without Dash starting it there (`plan` via Shift+Tab, `dontAsk`).
 * It can differ from the task's own mode: the user cycled it in the session,
 * or a policy refused bypass and the session fell back.
 */
export const SESSION_PERMISSION_MODES = [
  'default',
  'plan',
  'acceptEdits',
  'auto',
  'dontAsk',
  'bypassPermissions',
] as const;
export type SessionPermissionMode = (typeof SESSION_PERMISSION_MODES)[number];

export function isSessionPermissionMode(value: unknown): value is SessionPermissionMode {
  return SESSION_PERMISSION_MODES.includes(value as SessionPermissionMode);
}

/**
 * Whether a task can be switched to bypassPermissions, from Claude Code's
 * settings files. `disabled`: `permissions.disableBypassPermissionsMode` is
 * `"disable"` in some file (`managed` when an organization set it). `not-accepted`:
 * nobody accepted Claude Code's bypass warning in user or managed settings
 * (`skipDangerousModePermissionPrompt`), and `claude --bg` refuses bypass without it.
 */
export type BypassAvailability =
  | { available: true }
  | { available: false; reason: 'disabled'; managed: boolean }
  | { available: false; reason: 'not-accepted' };

/**
 * Which Claude model a task's `claude` session starts with. 'default' omits the
 * `--model` flag entirely so the user's own Claude Code config decides; the rest
 * map to the CLI's model aliases (`--model opus|sonnet|haiku|fable`).
 */
export const TASK_MODELS = ['default', 'opus', 'sonnet', 'haiku', 'fable'] as const;
export type TaskModel = (typeof TASK_MODELS)[number];

export interface Task {
  id: string;
  projectId: string;
  name: string;
  branch: string;
  path: string;
  useWorktree: boolean;
  permissionMode: PermissionMode;
  /** Model the task's `claude` session starts with. 'default' = respect the
   *  user's own Claude Code config (no `--model` flag). */
  model: TaskModel;
  branchCreatedByDash: boolean;
  linkedItems: LinkedItem[] | null;
  contextPrompt: string | null;
  /** Worktree path before the 0.16 move to `<repo>/.claude/worktrees/`; null
   *  when the task was never moved. Claude transcripts written before the move
   *  live under this path's encoded dir. */
  previousPath: string | null;
  /** Short id of the task's session under Claude Code's supervisor (`claude
   *  agents --json` `id`); null until the first dispatch. */
  jobId: string | null;
  /** Claude session UUID of that job; used for `--bg --resume` re-dispatches. */
  sessionId: string | null;
  /** Set when Dash or the supervisor stopped the session (archive, idle stop). */
  sessionStoppedAt: string | null;
  archivedAt: string | null;
  /** Whether the task's session can reach Dash with dashctl (control API). */
  dashAccess: boolean;
  /** The person's own `claude` flags for the session, as typed (shell
   *  quoting, no expansion); null when none. Checked by validateExtraArgs. */
  extraArgs: string | null;
  /** Extra folders the session may read and edit (`--add-dir`), full paths. */
  addDirs: string[];
  /** `--effort` for the session; null → Settings → Claude's default. */
  effort: TaskEffort | null;
  /** The custom agent the session runs as (`--agent`); null for none. Fixed at creation. */
  agent: string | null;
  /** The task's own env vars for its session, over Settings → Claude's and
   *  under Dash's own (buildSessionEnv); {} for none. Checked by taskEnv.ts.
   *  Names only: the values stay in main, encrypted where there is a keychain. */
  env: Record<string, TaskEnvValue>;
  /** Deny a tool call that would wait on a permission prompt, instead of
   *  waiting (`permissions.denyInsteadOfPrompting` in the task's settings file). */
  denyInsteadOfPrompting: boolean;
  /** The task that created this one through the control API; null when a
   *  person created it. Fixed at creation. */
  parentTaskId: string | null;
  /** Pinned to the top of the sidebar's task list, asleep or not. */
  favorite: boolean;
  /** Agents can't archive or delete it (dashctl); a person can, after a confirm. */
  protected: boolean;
  sortOrder: number;
  tokensBackfilledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Task creation modes. Each variant carries only the fields that are meaningful
 * for that mode — `baseRef` is a full ref (`origin/main`) for new-branch worktree
 * creation; `branch` is a plain branch name for existing-branch flows. The
 * discriminator stops impossible combinations (e.g. `pushRemote` on a non-worktree
 * task) from reaching the create handler.
 */
export type CreateTaskOptions = {
  name: string;
  permissionMode: PermissionMode;
  model: TaskModel;
  linkedItems?: LinkedItem[];
  /** Context for the agent: submitted with the first message and persisted, so
   *  the SessionStart hook re-injects it after /clear and /compact. */
  contextPrompt?: string;
  /** A one-shot instruction submitted as (the end of) the first message and
   *  never persisted, so /clear and /compact don't re-run it. The control API's
   *  `prompt`; the task dialog doesn't use it. */
  initialPrompt?: string;
  /** undefined → project taskDefaults.dashAccess → false. Resolved only in TaskService.create. */
  dashAccess?: boolean;
  /** Extra `claude` flags, as typed. undefined → the project's default from
   *  `.dash/config.local.json`. Resolved only in TaskService.create. */
  extraArgs?: string;
  /** `--add-dir` folders. undefined → the project's default from
   *  `.dash/config.local.json`. Resolved only in TaskService.create. */
  addDirs?: string[];
  /** null/undefined → Settings → Claude's default at each start. */
  effort?: TaskEffort | null;
  /** `--agent` name (listAgents); fixed for the task's life. */
  agent?: string | null;
  /** The task's own env vars (Task.env); undefined → none. */
  env?: Record<string, string>;
  denyInsteadOfPrompting?: boolean;
  /** Task.protected; undefined → not protected. */
  protected?: boolean;
} & (
  | { kind: 'worktree-new-branch'; baseRef: string; pushRemote: boolean }
  | { kind: 'worktree-existing'; branch: string; updateFromRemote?: boolean }
  | { kind: 'in-place-checkout'; branch: string; updateFromRemote?: boolean }
  | { kind: 'in-place-no-git' }
);

/** Input to `TaskService.create` (main), shared by the task dialog and the control API. */
export type CreateTaskInput = CreateTaskOptions & {
  projectId: string;
  parentTaskId?: string | null;
};

/** A task env var's value as the renderer and the control API see it: never
 *  the value. `unreadable`: saved under a keychain this build can't open
 *  (another build's or machine's), so the session won't start until it is entered again. */
export type TaskEnvValue = 'saved' | 'unreadable';

/** A task's env vars, all of them, as a change sets them: a value, or null
 *  to keep the saved one (the renderer never holds it). */
export type TaskEnvChange = Record<string, string | null>;

/** How this run keeps the secrets Dash saves (a task's env values). */
export interface SecretStorage {
  /** Encrypted with an OS keychain; else stored in plain text. */
  keychain: boolean;
  /** Not on a dev run on the installed app's data (`--real-data`), whose keychain isn't this build's. */
  writable: boolean;
}

/**
 * How a task's session is launched (the flags besides mode and model). A
 * patch changes only the keys it gives; a running session picks them up when
 * it restarts (applySessionSetting does that).
 */
export type TaskLaunchOptions = Pick<
  Task,
  'extraArgs' | 'addDirs' | 'effort' | 'denyInsteadOfPrompting'
> & { env: TaskEnvChange };

/** What `task:update` changes on a task: only the keys given, at least one. */
export type TaskPatch = {
  name?: string;
  /** Like the launch options, a running session picks it up when it restarts. */
  permissionMode?: PermissionMode;
  model?: TaskModel;
  /** Pinned to the top of the sidebar's task list. */
  favorite?: boolean;
  /** Agents (dashctl) can't archive or delete it. */
  protected?: boolean;
  /** Its session may reach Dash over dashctl; applies at its next session start. */
  dashAccess?: boolean;
  launchOptions?: Partial<TaskLaunchOptions>;
};

/** `task:update`: change a task's name, flags and launch settings in one write. */
export type UpdateTaskInput = { taskId: string; patch: TaskPatch };

/**
 * The ways another Claude Code session's SendMessage can reach a task's live
 * session. Both die with the session: a restart gets a new socket.
 */
export interface TaskMessageAddresses {
  /** `name [ref]`, the form ListAgents prints; the ref tells same-named sessions apart. */
  ref: string;
  /** `uds:<socket>`, what dashctl's `messageAddress` returns. */
  uds: string;
}

/** A task's `dashctl tasks notify` that no watch of its sender took: Dash holds it
 *  for the sender's next watch and shows it to the person. */
export interface HeldTaskNotice {
  taskId: string;
  projectId: string;
  taskName: string;
  text: string;
}

/** What `app:getControlInfo` reports for the Settings orchestrator row. */
export type ControlInfo = {
  /** `dashctl`, the command line other agents reach Dash with. */
  dashctlPath: string;
  /** False on win32: dashctl is a shell script, so the control API never starts. */
  supported: boolean;
};

export type CreateTaskResult = {
  task: StoredTask;
  session: 'deferred' | 'started' | 'needs-trust';
};

/** What a task delete removes besides the task row. Branch deletes only apply
 *  to branches Dash created; a missing flag means "keep". */
export interface DeleteTaskOptions {
  deleteWorktreeDir?: boolean;
  deleteLocalBranch?: boolean;
  deleteRemoteBranch?: boolean;
}

/** A renderer error for PostHog error tracking; main scrubs and throttles it. */
export interface RendererErrorReport {
  /** `window` (error event), `unhandledrejection`, `react-uncaught`, `react-caught`, `boot` (a store module's init). */
  source: 'window' | 'unhandledrejection' | 'react-uncaught' | 'react-caught' | 'boot';
  name: string;
  message: string;
  stack?: string;
}

/** A task's tokens and cost over every transcript of its sessions. Kept off
 *  `Task`, so a recompute doesn't re-render every view that takes the task. */
export interface TaskTokenTotals {
  totalTokens: number;
  totalCostUsd: number;
}

/** A task as its row holds it: the task and its token totals. */
export type StoredTask = Task & TaskTokenTotals;

/**
 * Machine-readable error category on a failed IpcResponse, so the renderer can
 * branch on the kind of failure instead of pattern-matching the message string.
 * - `VALIDATION`: arguments failed the handler's zod schema (a renderer bug).
 * - `NOT_FOUND`: the referenced entity (task, file, branch, commit…) is missing.
 * - `UNSUPPORTED_CLI`: the Claude Code CLI is missing or older than the floor
 *   Dash requires (`MIN_CLAUDE_VERSION`); the renderer shows the upgrade panel
 *   instead of falling back to a shell.
 * - `UNTRUSTED_WORKSPACE`: Claude Code refused to start a background session
 *   because its workspace trust prompt was never accepted for the folder; the
 *   pane shows that prompt (`ptyTrustWorkspace`) and starts again.
 * - `UNTRUSTED_ADD_DIR`: the same, for a folder the task adds (`--add-dir`);
 *   `data.folder` names it. The pane offers the same prompt, in that folder.
 * - `CONFLICT`: a conditional write found the row changed (or gone) since the
 *   version it named; `data` holds the current row, if any.
 * - `UNAUTHORIZED`: the project's connection has no token that works (Azure
 *   DevOps answered 401/403 to its PAT, or Dash can't decrypt the saved one);
 *   the renderer offers to reconnect.
 * - `GH_SIGNED_OUT`: a GitHub read failed and the GitHub CLI has no login;
 *   the renderer offers `gh auth login`.
 * - `GH_MISSING`: the same, with the GitHub CLI not on Dash's PATH; the
 *   renderer offers to install it.
 * - `AZ_SIGNED_OUT`: an Azure DevOps project with no PAT saved, whose Azure
 *   CLI has no login (or one Azure DevOps refuses); the renderer offers
 *   `az login`, or a token instead.
 * - `AZ_MISSING`: the same, with the Azure CLI not on Dash's PATH; the
 *   renderer offers to install it, or a token instead.
 * - `BUSY`: another process holds what the request needs (a git command
 *   holding the repository's index); trying again later may work.
 * - `ENV_UNREADABLE`: a task's session won't start on env values Dash can't
 *   decrypt (another build's or machine's keychain); the message names them,
 *   and the person enters them again in Task settings.
 * - `REMOTE`: git couldn't use a remote (a refused sign-in or access, a
 *   missing repository or commit, a rejected push, the network); the message
 *   says which and what to do, and `link` may name Dash's page for the fix.
 * - `UNKNOWN`: any other caught error (the default).
 */
export type IpcErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'UNSUPPORTED_CLI'
  | 'UNTRUSTED_WORKSPACE'
  | 'UNTRUSTED_ADD_DIR'
  /** The caller cancelled the request (`lsp:cancel`). */
  | 'CANCELLED'
  /** What the request needs isn't there: the document's language server (not installed or
   *  failed), or an app to open a file with. */
  | 'UNAVAILABLE'
  /** A file read was given a directory. */
  | 'IS_DIRECTORY'
  | 'CONFLICT'
  | 'UNAUTHORIZED'
  | 'GH_SIGNED_OUT'
  | 'GH_MISSING'
  | 'AZ_SIGNED_OUT'
  | 'AZ_MISSING'
  | 'BUSY'
  | 'ENV_UNREADABLE'
  | 'REMOTE'
  | 'UNKNOWN';

/** A handler's answer when it succeeded; with no `T`, `{ success: true }`. */
export type IpcOk<T> = [T] extends [void]
  ? { success: true; data?: undefined }
  : { success: true; data: T };

interface IpcFailureOf<C extends IpcErrorCode> {
  success: false;
  error: string;
  code: C;
  /** Dash's page for the fix (one of `FIX_PAGES`): never a URL a server or
   *  git wrote, which stays plain text in `error`. */
  link?: FixPage;
}

/** A handler's answer when it failed: always coded; `D` is what a channel's
 *  coded failure carries (the current row on `CONFLICT`). */
export type IpcFailure<C extends IpcErrorCode = IpcErrorCode, D = never> = [D] extends [never]
  ? IpcFailureOf<C>
  : IpcFailureOf<C> & { data: D };

/**
 * What every invoke channel answers. `Coded` names the channel's failures
 * that carry data; every other code answers a plain `IpcFailure`.
 */
export type IpcResponse<T = void, Coded extends IpcFailure = never> =
  | IpcOk<T>
  | IpcFailure<Exclude<IpcErrorCode, Coded['code']>>
  | Coded;
