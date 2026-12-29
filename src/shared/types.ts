import type { TaskEffort } from './effort';
import type { TabChoices, TabChoicesChange } from './sidebarTabs';
import type { AzureDevOpsWorkItemRef } from './ado';
import type { TaskEnvChange, TaskEnvValue } from './taskEnv';
import type { TaskTokenTotals } from './tokenStats';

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

/**
 * What `project:save` takes: a new project (no `id`) needs its name and path;
 * an update by `id` carries only what it changes, so it never writes back a
 * field another writer changed since the caller read it.
 */
export type ProjectInput = Omit<Partial<Project>, 'id'> &
  ({ id?: undefined; name: string; path: string } | { id: string });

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
  /** Markdown, as is the acceptance criteria, in every link this Dash builds (main reads the
   *  item to link it); a link an older Dash stored holds Azure DevOps' HTML. */
  description?: string;
  acceptanceCriteria?: string;
  parents?: AzureDevOpsWorkItemRef[];
  /** Dash couldn't read it when the task was created: the link holds what its listing gave, no text. */
  textUnread?: true;
}

export type LinkedItem = LinkedGithubIssue | LinkedAdoWorkItem;

/** The forge's name, as people say it. */
export const providerName = (p: LinkedItem['provider']): string =>
  p === 'ado' ? 'Azure DevOps' : 'GitHub';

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
  /** A prompt no session has been given yet: the task's next start submits it. Null for none. */
  pendingPrompt: string | null;
  /** Worktree path before the 0.16 move to `<repo>/.claude/worktrees/`; null
   *  when the task was never moved. Claude transcripts written before the move
   *  live under this path's encoded dir. */
  previousPath: string | null;
  /** Short id of the task's session under Claude Code's supervisor (`claude
   *  agents --json` `id`); null until the first dispatch. */
  jobId: string | null;
  /** Claude session UUID of that job; used for `--bg --resume` re-dispatches. */
  sessionId: string | null;
  /** The account (shared/accounts) the task's job and conversation are in, where
   *  they stay; null while it has neither, nor a copy of one to begin with. */
  sessionHome: string | null;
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
  /** Nobody watches the session: what would wait on them is denied
   *  (`permissions.denyInsteadOfPrompting` in the task's settings file), and it is told so. */
  denyInsteadOfPrompting: boolean;
  /** The main task this one is under, as last set; it may since be archived or
   *  gone, so read it through `groupTasks` (shared/mainTask). */
  parentTaskId: string | null;
  /** The task that created this one through the control API; null when a
   *  person created it. Fixed at creation. */
  createdByTaskId: string | null;
  /** Pinned to the top of the sidebar's task list, asleep or not. */
  favorite: boolean;
  /** Agents can't archive or delete it (dashctl); a person can, after a confirm. */
  protected: boolean;
  /** The task sidebar's tabs this task shows or hides, over its project's and the app's choice. */
  sidebarTabs: TabChoices;
  /** Its session shows as a conversation, or in its terminal; null goes by the setting. */
  showConversation: boolean | null;
  sortOrder: number;
  /** When the transcript read behind its token total started; null when none covers
   *  every session and transcript path recorded for it. */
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
  /** undefined → project taskDefaults.dashAccess → false. Resolved only in createTask. */
  dashAccess?: boolean;
  /** Extra `claude` flags, as typed. undefined → the project's default from
   *  `.dash/config.local.json`. Resolved only in createTask. */
  extraArgs?: string;
  /** `--add-dir` folders. undefined → the project's default from
   *  `.dash/config.local.json`. Resolved only in createTask. */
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
  /** Its sessions start with Remote Control on, the first included. */
  remoteControl?: boolean;
  /** The main task it goes under, null for the top level; undefined → beside or
   *  under the task that creates it, if one does (createTask). */
  parentTaskId?: string | null;
  /** Its first session starts as a copy of the conversation of the main task it goes under. */
  copyConversation?: boolean;
  /** The account the task runs on, its own choice; left out, it inherits one. */
  account?: string;
} & (
  | { kind: 'worktree-new-branch'; baseRef: string; pushRemote: boolean }
  | { kind: 'worktree-existing'; branch: string; updateFromRemote?: boolean }
  | { kind: 'in-place-checkout'; branch: string; updateFromRemote?: boolean }
  | { kind: 'in-place-no-git' }
);

/** Input to `createTask` (main), shared by the task dialog and the control API. */
export type CreateTaskInput = CreateTaskOptions & { projectId: string };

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
  /** Move it under a main task, or out to the top level (null). */
  parentTaskId?: string | null;
  /** Merged into the task's own, per tab. */
  sidebarTabs?: TabChoicesChange;
  /** null goes by the setting again. */
  showConversation?: boolean | null;
  launchOptions?: Partial<TaskLaunchOptions>;
};

/** What came of a request to have a task's conversation on an account. */
export interface MoveAnswer {
  /**
   * `there`: it is on that one. `waits`: it moves once the turn that runs has
   * ended. `calledOff`: a later request took this one's place. `tooLate`: asked
   * to stay, it had moved already.
   */
  outcome: 'there' | 'waits' | 'calledOff' | 'tooLate';
  /** The account it is on now. */
  on: string;
}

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

export type CreateTaskResult = {
  task: StoredTask;
  session: 'deferred' | 'started' | 'needs-trust';
};

/** The ids of the linked work items main couldn't link as read: `unread` linked without their
 *  text, `refused` (another project's, or sent for a project on another forge) left out. */
export interface LinkedItemsShortfall {
  unread: number[];
  refused: number[];
}

/** What becomes of the open tasks under a main task that is archived or deleted. */
export const TASKS_UNDER_CHOICES = ['archive', 'moveOut'] as const;
export type TasksUnderChoice = (typeof TASKS_UNDER_CHOICES)[number];

/** What a task delete removes besides the task row. Branch deletes only apply
 *  to branches Dash created; a missing flag means "keep". */
export interface DeleteTaskOptions {
  deleteWorktreeDir?: boolean;
  deleteLocalBranch?: boolean;
  deleteRemoteBranch?: boolean;
  /** For a main task with open tasks under it, which is refused without it. */
  tasksUnder?: TasksUnderChoice;
}

/** A task as its row holds it: the task and its token totals. */
export type StoredTask = Task & TaskTokenTotals;
