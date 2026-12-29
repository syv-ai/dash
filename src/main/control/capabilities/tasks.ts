import { randomBytes } from 'crypto';
import { z } from 'zod';
import { caught } from '@shared/caught';
import type { ActivityInfo } from '@shared/activity';
import type {
  CreateTaskInput,
  CreateTaskResult,
  DeleteTaskOptions,
  LinkedAdoWorkItem,
  LinkedGithubIssue,
  LinkedItem,
  LinkedItemsShortfall,
  PermissionMode,
  Project,
  StoredTask,
  Task,
  TaskLaunchOptions,
  TaskPatch,
} from '@shared/types';
import type { TaskEnvChange } from '@shared/taskEnv';
import type { StatusLineData } from '@shared/statusLine';
import { leftText, type LeftBehind, type SystemReport } from '@shared/systemHealth';
import { TASK_EFFORTS } from '@shared/effort';
import { normalizeAddDirs } from '@shared/addDirs';
import { pluginDirsOf } from '@shared/pluginDirs';
import { parseEnvAssignments } from '@shared/taskEnv';
import type { AgentDefinition } from '@shared/slashCommands';
import {
  githubIssueRef,
  githubRepoUrl,
  isGithubRepoOf,
  parseAdoRemote,
  prOfRemote,
  providerForRemote,
} from '@shared/urls';
import type { PrRef, PullRequestInfo } from '@shared/pr';
import type { PrSnapshot } from '@main/services/review';
import type { WorkspaceTaskDefaults } from '@shared/workspaceConfig';
import type { LiveSessionOf, messageAddress } from '@main/services/claude';
import type {
  TaskInbox,
  TaskMessageLog,
  TerminalMirror,
  ActivityTiming,
  RemoteControlStatus,
  Restarted,
} from '@main/services/session';
import type {
  CreateTaskRunOptions,
  DeletedTask,
  TaskNotice,
  TaskNoticeBoard,
} from '@main/services/tasks';
import {
  agentNameSchema,
  permissionModeSchema,
  taskEffortSchema,
  taskModelSchema,
} from '@shared/schemas/task';
import { ControlError, defineCapability, type Registry } from '../registry';
import { forgeNumber } from './fields';
import { messageHeader, replyAfterMessage } from './transcriptReply';
import { assertLaunchOptions } from './launchOptionsGate';
import { cutText } from '@shared/markdownText';
import { callerString } from '@main/utils/callers';
import { IpcError } from '@main/utils/errors';
import { shownProcesses } from './system';
import { watchTasks, type TaskWatchSource } from './taskWatch';
import { contextView, type TaskApiState, type TaskView } from './taskState';

/** Everything the task capabilities touch outside `control/`; index.ts wires the real services. */
export interface TaskCapabilityDeps {
  getListedProjects(): Project[];
  getProject(id: string): Project | undefined;
  getTask(id: string): StoredTask | undefined;
  /** Every task of the project, archived ones included. */
  getTasks(projectId: string): StoredTask[];
  getActivity(): Record<string, ActivityInfo>;
  /** The task's own turn runs, also beside a prompt that keeps it waiting (ActivityMonitor). */
  isTurnRunning(taskId: string): boolean;
  /** When each session last spoke and since when it waits (ActivityMonitor.getTiming). */
  getActivityTiming(): Record<string, ActivityTiming>;
  /** Each session's last status line: context and cost (ContextUsageService). */
  getStatusLine(): Record<string, StatusLineData>;
  getUntrustedRoot(taskId: string): string | undefined;
  /** What was asked of remote control in the task, and what its session has. */
  getRemoteControl(taskId: string): RemoteControlStatus;
  /** Each task's running session, for one look at them (claudeSessionRegistry). */
  getLiveSessions(): LiveSessionOf;
  onActivityChange: (listener: () => void) => () => void;
  /** Subscribe to task list changes (created, archived, restored, deleted); returns the unsubscribe. */
  onTasksChange: (listener: () => void) => () => void;
  taskDefaults(projectPath: string): WorkspaceTaskDefaults | undefined;
  /** The project's default branch's ref, when nothing names a base (`projectDefaultBranch`). */
  resolveBaseRef(projectPath: string): Promise<string>;
  /** The branch checked out in the folder now; null on a detached HEAD. */
  currentBranch(projectPath: string): Promise<string | null>;
  /** A valid branch name that exists locally or on origin (`branchExists`). */
  branchExists(projectPath: string, branch: string): Promise<boolean>;
  /** Re-read Claude Code's trust for the task's folder, clearing a stale
   *  needs-trust mark; true when the task is not (or no longer) untrusted. */
  recheckTrust(taskId: string): Promise<boolean>;
  createTask(input: CreateTaskInput, opts: CreateTaskRunOptions): Promise<CreateTaskResult>;
  archiveTask(id: string): Promise<LeftBehind | null>;
  restoreTask(id: string): Promise<void>;
  deleteTask(id: string, opts: DeleteTaskOptions): Promise<DeletedTask>;
  /** Save a patch to a task (updateTask), as Task settings does. */
  updateTask(id: string, patch: TaskPatch): StoredTask;
  /** The custom agents a session in the project can run as (`--agent`),
   *  with the plugins of its `--plugin-dir` folders. */
  listAgents(project: Project, pluginDirs: string[]): Promise<AgentDefinition[]>;
  /** One session start (taskSessionService.restartAndStart), so an open pane re-attaches.
   *  `fresh`: a new conversation; `prompt`: the new job's first message. */
  /** `isQueued`: the caller has had its answer. */
  restartSession(
    id: string,
    opts?: { fresh?: boolean; prompt?: string; isQueued?: boolean },
  ): Promise<Restarted>;
  /** Rejects where a restart with `prompt` would be refused now for one that waits. */
  assertTakesPrompt(id: string, prompt: string): Promise<void>;
  /** Restart the session a task has by its turn, for a change to how it launches, and store
   *  `remoteControl` with it (taskSessionService.relaunch); null when it has none. */
  relaunchSession(id: string, change: { remoteControl?: boolean }): Promise<Restarted | null>;
  startSession(id: string): Promise<Restarted>;
  /** Drop the prompt that waits for the task's next start; returns it, null when none waits. */
  dropPendingPrompt(id: string): Promise<string | null>;
  /** `claude logs` of the job of a task that has one: the raw repaint stream. */
  readLogs(task: StoredTask): Promise<string>;
  openTask(task: Task): void;
  /** `gh issue view` in the project folder; throws with gh's reason. */
  getGithubIssue(projectPath: string, issueNumber: number): Promise<LinkedGithubIssue>;
  /** Null when the project isn't on Azure DevOps; throws when its connection can't be used. */
  getAdoWorkItem(projectId: string, id: number): Promise<LinkedAdoWorkItem | null>;
  /** `items` as the New Task dialog links them (readLinkedItems): each work item read again,
   *  linked without its text where that fails, left out where it isn't the project's;
   *  rejects on a connection to fix. */
  readLinkedItems(
    projectId: string,
    items: LinkedItem[],
  ): Promise<{ items: LinkedItem[] } & LinkedItemsShortfall>;
  /** linkTaskItems: store, add to the context, comment the branch. */
  linkItems(taskId: string, items: LinkedItem[]): Promise<StoredTask>;
  /** PR `number` of the project as its forge tells it; null when it has none. */
  getPr(projectId: string, number: number): Promise<PullRequestInfo | null>;
  /** The web URL of the repository gh resolves for checkout `cwd`, whose origin is `remote`;
   *  rejects with why gh couldn't say (offline, signed out, no remote on a host it knows). */
  ghRepoUrl(cwd: string, remote: string | null): Promise<string | null>;
  /** A fresh reading of every running session's memory and processes; rejects when there is none. */
  systemRead(): Promise<SystemReport>;
  /** The PRs linked to the task beyond its branch's own, newest link first. */
  linkedPrs(taskId: string): PrRef[];
  /** Link a PR by hand, with the PR as the forge just told it, and tell the
   *  renderer; false when it already was. */
  linkPr(taskId: string, pr: PrRef, snapshot: PrSnapshot): boolean;
  /** Unlink a PR and tell the renderer; false when it wasn't linked. */
  unlinkPr(taskId: string, pr: PrRef): boolean;
  /** The inbox a session in the task's folder reported on that socket (taskInbox.ts); undefined when none did. */
  getInbox(taskId: string, socket: string): TaskInbox | undefined;
  dropInbox(taskId: string, socket: string): void;
  /** Write one message into an inbox, once (taskInbox.postToInbox); rejects with an InboxWriteError. */
  postToInbox(inbox: TaskInbox, text: string): Promise<void>;
  /** A postToInbox rejection that certainly did not deliver (InboxWriteError, delivered 'no'). */
  isUndelivered(err: unknown): boolean;
  /** Where SendMessage reaches a job's live session (`uds:<socket>`); null when none runs (claudeSessionRegistry). */
  messageAddress: typeof messageAddress;
  /** A terminal that renders a session's raw repaint stream as text (TerminalMirror). */
  createMirror(
    cols: number,
    rows: number,
  ): Pick<TerminalMirror, 'write' | 'toPlainText' | 'dispose'>;
  /** The messages tasks.message sent, per task, for tasks.reply (taskInbox.ts). */
  messages: TaskMessageLog;
  /** Return addresses and notice delivery for tasks.notify and tasks.watch (taskNotices.ts). */
  notices: TaskNoticeBoard;
  /** Where the task's current session writes its transcript, when no hook named it; null if unknown. */
  transcriptPathFor(task: Task): string | null;
  /** A transcript's text; null when it can't be read. */
  readTranscript(path: string): Promise<string | null>;
  /** Show the person a notice no watch of its sender took (it's held for the next). */
  showHeldNotice(task: Task, notice: TaskNotice): void;
}

const STATE_FROM_ACTIVITY: Record<ActivityInfo['state'], TaskApiState> = {
  busy: 'working',
  idle: 'idle',
  waiting: 'waiting',
  error: 'error',
  stopped: 'stopped',
};

/** What a task view reads besides the row, all keyed by task id. */
export interface TaskViewSources {
  activity: Record<string, ActivityInfo>;
  timing: Record<string, ActivityTiming>;
  statusLine: Record<string, StatusLineData>;
  untrustedRoot: (taskId: string) => string | undefined;
  remoteControl: TaskCapabilityDeps['getRemoteControl'];
  liveSessionOf: LiveSessionOf;
  messageAddress: TaskCapabilityDeps['messageAddress'];
}

/** The sources as the deps give them now. */
export function viewSources(
  deps: Pick<
    TaskCapabilityDeps,
    | 'getActivity'
    | 'getActivityTiming'
    | 'getStatusLine'
    | 'getUntrustedRoot'
    | 'getRemoteControl'
    | 'getLiveSessions'
    | 'messageAddress'
  >,
): TaskViewSources {
  return {
    activity: deps.getActivity(),
    timing: deps.getActivityTiming(),
    statusLine: deps.getStatusLine(),
    untrustedRoot: deps.getUntrustedRoot,
    remoteControl: deps.getRemoteControl,
    liveSessionOf: deps.getLiveSessions(),
    messageAddress: deps.messageAddress,
  };
}

const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

/** The one place the API's task view comes from (tasks.get/list/wait/wake). */
export function toTaskView(task: StoredTask, sources: TaskViewSources): TaskView {
  const info = sources.activity[task.id];
  const timing = sources.timing[task.id];
  const line = sources.statusLine[task.id];
  const trustRoot = sources.untrustedRoot(task.id);
  const session = sources.liveSessionOf(task);
  const address = sources.messageAddress(session);
  let state: TaskApiState = info ? STATE_FROM_ACTIVITY[info.state] : 'stopped';
  // The registry sees a started session before the monitor's next poll does:
  // a reachable session is never reported stopped.
  if (state === 'stopped' && address) {
    state = session?.status === 'busy' ? 'working' : 'idle';
  }
  let detail = info?.detail ?? (info?.state === 'error' ? info.error?.message : undefined);
  if (trustRoot) {
    state = 'needs-trust';
    detail = `Claude Code's workspace trust prompt for ${trustRoot} needs a person: open the task in Dash`;
  }
  const view: TaskView = {
    id: task.id,
    projectId: task.projectId,
    name: task.name,
    branch: task.branch,
    path: task.path,
    state,
    parentTaskId: task.parentTaskId,
    createdByTaskId: task.createdByTaskId,
    dashAccess: task.dashAccess,
    archived: task.archivedAt != null,
    createdAt: task.createdAt,
    messageAddress: address,
    messaging: task.permissionMode === 'bypassPermissions' ? 'needs-approval' : 'direct',
    effort: task.effort,
    addDirs: task.addDirs,
    extraArgs: task.extraArgs,
    agent: task.agent,
    envNames: Object.keys(task.env),
    envUnreadable: Object.keys(task.env).filter((k) => task.env[k] === 'unreadable'),
    denyInsteadOfPrompting: task.denyInsteadOfPrompting,
    pendingPrompt: task.pendingPrompt,
    remoteControl: sources.remoteControl(task.id),
    protected: task.protected,
    tool: info?.tool
      ? {
          name: info.tool.toolName,
          label: info.tool.label,
          ...(info.tool.input ? { input: info.tool.input } : {}),
        }
      : null,
    permissionMode: info?.permissionMode ?? null,
    lastActiveAt: iso(timing?.lastActiveAt),
    waitingSince: state === 'waiting' ? iso(timing?.waitingSince) : null,
    context: line?.contextUsage ? contextView(line.contextUsage) : null,
    costUsd: line?.cost ? line.cost.totalCostUsd : null,
    totalTokens: task.totalTokens,
    totalCostUsd: task.totalCostUsd,
  };
  if (detail) view.detail = detail;
  return view;
}

/** A task an agent starts: any mode but bypassPermissions, auto by default. */
function withoutBypass(
  mode: PermissionMode | undefined,
): Exclude<PermissionMode, 'bypassPermissions'> {
  return !mode || mode === 'bypassPermissions' ? 'auto' : mode;
}

const taskIdInput = z.object({ taskId: z.string().describe('The task id') });

/** The launch inputs tasks.create and tasks.configure share (`--add-dir` repeats). */
const launchInputs = {
  addDir: z
    .array(z.string())
    .optional()
    .describe(
      'A folder the session may also read and edit (claude --add-dir); repeat for more. Claude Code must trust it',
    ),
  extraArgs: z
    .string()
    .optional()
    .describe(
      "Your own claude flags, as one shell-quoted line (e.g. '--chrome'). Flags Dash sets itself (permissions, model, effort, agent, settings, …) are refused",
    ),
  env: z
    .array(z.string())
    .optional()
    .describe(
      "An env var for the session, KEY=VALUE (e.g. --env TEAMWORK_SEAT=lead); repeat for more. Dash's own keys, ANTHROPIC_*, CLAUDE_CODE_* and credentials are refused, and from a task also keys that make a program run code (NODE_OPTIONS, LD_*, GIT_SSH_COMMAND, EDITOR, …)",
    ),
  denyInsteadOfPrompting: z
    .boolean()
    .optional()
    .describe(
      "For a task nobody watches: deny a tool call that would wait on a permission prompt, leave out AskUserQuestion and plan mode's tools, and tell the session to state its assumptions and continue (Claude Code permissions.denyInsteadOfPrompting, 2.1.319+)",
    ),
  remoteControl: z
    .boolean()
    .optional()
    .describe(
      "Start the task's sessions with Claude Code's Remote Control on, so the person can follow and steer it from claude.ai or their phone. It connects a few seconds after the start (after a restart or wake, `dashctl tasks get` can take a minute to say so), or not at all where Claude Code refuses it (an API key sign-in, an organization's policy): `dashctl tasks get` says which, or that Dash can't tell",
    ),
};

/** `--env` words as assignments and whether `--env ''` was among them, or a
 *  400; undefined when not given. */
function envOf(
  words: string[] | undefined,
): { clear: boolean; env: Record<string, string> } | undefined {
  if (words === undefined) return undefined;
  const parsed = parseEnvAssignments(words);
  if (!parsed.ok) throw new ControlError(400, parsed.error);
  return { clear: parsed.clear, env: parsed.env };
}

/**
 * `tasks configure`'s env change over the task's saved vars: each `--env`
 * var set, each `--unset` one removed, every other kept as it is; `--env ''`
 * drops the others first, so it and assignments replace the whole set.
 * Undefined when neither is given.
 */
function envChange(
  saved: Readonly<Record<string, unknown>>,
  given: { clear: boolean; env: Record<string, string> } | undefined,
  unset: string[] | undefined,
): TaskEnvChange | undefined {
  if (given === undefined && unset === undefined) return undefined;
  const change: TaskEnvChange = given?.clear
    ? {}
    : Object.fromEntries(Object.keys(saved).map((k) => [k, null]));
  Object.assign(change, given?.env);
  for (const key of unset ?? []) {
    if (given && key in given.env) {
      throw new ControlError(400, `--unset ${key}: --env sets ${key} in the same call`);
    }
    if (!(key in saved)) throw new ControlError(400, `--unset ${key}: the task has no ${key}`);
    delete change[key];
  }
  return change;
}

/** `protected`: only true from the API. Lifting it would let the same agent archive next. */
const protectedInput = z
  .boolean()
  .optional()
  .describe(
    'Protect the task: no agent can archive or delete it over dashctl (only true; a person lifts it in Task settings)',
  );

function assertCanSetProtected(value: boolean | undefined): void {
  if (value === false) {
    throw new ControlError(
      403,
      "only a person can lift a task's protection, in Task settings: an agent that could would then archive it",
    );
  }
}

/** The refusal for an agent archiving or deleting a protected task. */
function assertNotProtected(task: Task, action: 'archive' | 'delete'): void {
  if (task.protected) {
    throw new ControlError(403, `${task.name} is protected; a person ${action}s it in Dash.`);
  }
}

/** The one refusal for acting on an archived task (wake, open, restart, services). */
export function assertNotArchived(task: Task): void {
  if (task.archivedAt) throw new ControlError(409, `${task.name} is archived; restore it first`);
}

const LISTED_PROMPT = 200;

const inShort = (prompt: string | null) =>
  prompt && prompt.length > LISTED_PROMPT ? `${cutText(prompt, LISTED_PROMPT)}…` : prompt;

/** What a start answers with of an earlier prompt that didn't go along. */
const promptNotSent = (started: Restarted | null) =>
  started?.promptNotSent ? { promptNotSent: started.promptNotSent } : {};

/** Never an option, path or revision expression: it reaches `git checkout` /
 *  `git worktree add`. Git's own check (deps.branchExists) runs after. */
const branchName = z
  .string()
  .trim()
  .min(1)
  .refine(
    (b) =>
      !/^[-./]/.test(b) &&
      !b.endsWith('/') &&
      !b.endsWith('.') &&
      !b.endsWith('.lock') &&
      !b.includes('..') &&
      !b.includes('@{') &&
      // eslint-disable-next-line no-control-regex
      !/[\s~^:?*\\[\]\x00-\x1f\x7f]/.test(b),
    'not a branch name',
  );

/** `--issue` and `--work-item`, on tasks.create and tasks.link. */
const linkInputs = {
  issue: z
    .union([z.string(), z.number()])
    .optional()
    .describe("A GitHub issue of the project's repository to link: its number, #number or URL"),
  workItem: forgeNumber
    .optional()
    .describe(
      'An Azure DevOps work item id to link (the project needs an Azure DevOps connection)',
    ),
};

/** A work item by its id alone, as `--work-item` names it: what links when Azure DevOps can't answer for it. */
function workItemRef(project: Project, id: number): LinkedAdoWorkItem {
  const ado = project.gitRemote ? parseAdoRemote(project.gitRemote) : null;
  const url = ado
    ? `${ado.organizationUrl}/${encodeURIComponent(ado.project)}/_workitems/edit/${id}`
    : '';
  return { provider: 'ado', id, title: `Work item ${id}`, url, type: '', state: '' };
}

/**
 * The web page of the GitHub repository the checkout at `cwd` takes issues
 * and PRs from: the one gh resolves (upstream's in a fork, where gh looks a
 * number up), else a github.com remote's. Neither, and it fails for gh's own
 * reason (offline, signed out, no remote on a host it knows): any other host
 * may not be GitHub at all, so no pasted URL is taken as the project's.
 */
async function githubRepoOf(
  project: Project,
  cwd: string,
  deps: Pick<TaskCapabilityDeps, 'ghRepoUrl'>,
): Promise<string> {
  const ofOrigin = githubRepoUrl(project.gitRemote);
  const repo =
    (await deps.ghRepoUrl(cwd, project.gitRemote).catch((err: unknown) => {
      if (!ofOrigin) throw err;
      caught('control.ghRepo', err);
      return null;
    })) ?? ofOrigin;
  if (!repo) {
    throw new ControlError(400, `gh names no GitHub repository for ${project.name}`);
  }
  return repo;
}

/** An issue's or PR's number as typed, refused where no forge could have it. */
function readNumber(typed: string | number): number {
  const read = forgeNumber.safeParse(Number(typed));
  if (!read.success) throw new ControlError(400, `${typed} is too large for a number`);
  return read.data;
}

/**
 * `123`, `#123` or the issue's URL, which must be of the project's GitHub
 * repository (`githubRepoOf`). A project with no GitHub remote (a plain
 * folder, the orchestrator's, one on another forge) has no issues, in either
 * form.
 */
export async function issueNumber(
  ref: string | number,
  project: Project,
  deps: Pick<TaskCapabilityDeps, 'ghRepoUrl'>,
): Promise<number> {
  if (providerForRemote(project.gitRemote) !== 'github') {
    throw new ControlError(400, `${project.name} has no GitHub remote`);
  }
  const s = String(ref).trim();
  const plain = s.match(/^#?([1-9]\d*)$/);
  if (plain) return readNumber(plain[1]!);
  const issue = githubIssueRef(s);
  if (!issue) throw new ControlError(400, `${s} is not an issue number or GitHub issue URL`);
  const repo = await githubRepoOf(project, project.path, deps);
  if (!isGithubRepoOf(issue, repo)) {
    throw new ControlError(
      400,
      `${issue.host}/${issue.slug} is not ${project.name}'s repository (${repo})`,
    );
  }
  return readNumber(issue.number);
}

/** `--pr` on tasks.link and tasks.unlink. */
const prInput = z
  .union([z.string(), z.number()])
  .describe("A PR of the project's repository: its number, #number or URL");

/** `123`, `#123` or the PR's URL, which must be of the task's checkout's
 *  repository: on GitHub `githubRepoOf`, on Azure DevOps the remote's. */
async function prRefOf(
  ref: string | number,
  project: Project,
  task: StoredTask,
  deps: Pick<TaskCapabilityDeps, 'ghRepoUrl'>,
): Promise<PrRef> {
  const provider = providerForRemote(project.gitRemote);
  if (!provider) {
    throw new ControlError(400, `${project.name} has no GitHub or Azure DevOps remote`);
  }
  const s = String(ref).trim();
  const plain = s.match(/^#?([1-9]\d*)$/);
  if (plain) return { provider, number: readNumber(plain[1]!) };
  const repo =
    provider === 'github' ? await githubRepoOf(project, task.path, deps) : project.gitRemote;
  const pr = prOfRemote(s, repo);
  if (!pr) {
    throw new ControlError(
      400,
      `${s} is not a PR number or a PR URL of ${project.name}'s repository`,
    );
  }
  return { ...pr, number: readNumber(pr.number) };
}

/** What a `tasks configure` whose restart failed left behind. */
function keptText({ saves, isDropped }: { saves: boolean; isDropped: boolean }): string {
  if (!isDropped) return "What you gave is kept for the session's next start.";
  const remoteControl = 'Remote Control stays as it was: give it again.';
  return saves
    ? `The rest of what you gave is kept for the session's next start. ${remoteControl}`
    : remoteControl;
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Output is replayed into a terminal this size (`claude logs` repaints a full screen). */
const OUTPUT_COLS = 200;
const OUTPUT_ROWS = 50;
/** How often tasks.wake re-reads the session registry while it waits. */
const WAKE_POLL_MS = 500;
/** tasks.message: how long a stopped session gets to start and report its inbox. */
const MESSAGE_START_MS = 30_000;
/** tasks.message: how long a running session with no inbox known gets to report one. */
const INBOX_GRACE_MS = 3_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** How often tasks.watch re-reads its views anyway (a session's message address fires no event). */
const WATCH_POLL_MS = 2_000;
/** tasks.wait and tasks.wake: under Claude Code's two-minute default Bash timeout. */
const timeoutSec = z.number().min(0).max(110).default(60);

type WaitUntil = 'idle' | 'waiting' | 'not-working' | 'change';

function matchesUntil(until: WaitUntil, view: TaskView, initial: TaskView): boolean {
  switch (until) {
    case 'idle':
      return view.state === 'idle';
    case 'waiting':
      return view.state === 'waiting';
    case 'not-working':
      return view.state !== 'working';
    case 'change':
      return view.state !== initial.state;
  }
}

/** What a task that goes may have left running, as an answer's field; none for nothing. */
const mayStillRun = (left: LeftBehind | null) =>
  left ? { mayStillRun: { message: leftText(left), processes: left.processes } } : {};

export function registerTaskCapabilities(registry: Registry, deps: TaskCapabilityDeps): void {
  const view = (task: StoredTask): TaskView => toTaskView(task, viewSources(deps));
  /** view, after re-reading trust for a task marked untrusted (it may have
   *  been accepted outside Dash since). */
  const freshView = async (task: StoredTask): Promise<TaskView> => {
    if (deps.getUntrustedRoot(task.id)) await deps.recheckTrust(task.id);
    return view(task);
  };
  /** tasks.get's view: the task's, with the PRs linked to it. */
  const fullView = async (task: StoredTask) => ({
    ...(await freshView(task)),
    linkedPrs: deps.linkedPrs(task.id),
  });
  /** What the task's session holds and has started; nothing known while it isn't running,
   *  or where the reading failed: that mustn't cost the caller the task's view. */
  const usageOf = async (taskId: string) => {
    const report = await deps.systemRead().catch((err: unknown) => {
      caught('control.systemRead', err, 'no memory reading');
      return null;
    });
    const usage = report?.tasks.find((t) => t.taskId === taskId);
    return {
      memoryBytes: usage?.memoryBytes ?? null,
      processes: shownProcesses(usage?.processes ?? []),
    };
  };
  /** The registry already checked the target exists and is in scope. */
  const taskOrThrow = (id: string): StoredTask => {
    const task = deps.getTask(id);
    if (!task) throw new ControlError(404, 'task not found');
    return task;
  };
  /** The GitHub issue `--issue` names, as the task dialog stores it. */
  const fetchIssue = async (project: Project, issue: string | number): Promise<LinkedItem> => {
    const n = await issueNumber(issue, project, deps);
    try {
      return await deps.getGithubIssue(project.path, n);
    } catch (err) {
      throw new ControlError(404, `issue #${n}: ${reasonOf(err)}`, undefined, { cause: err });
    }
  };
  /** Fetch what `--issue` / `--work-item` name, as the task dialog stores them. */
  const fetchLinkedItems = async (
    project: Project,
    input: { issue?: string | number; workItem?: number },
  ): Promise<LinkedItem[]> => {
    const items: LinkedItem[] = [];
    if (input.issue !== undefined) items.push(await fetchIssue(project, input.issue));
    if (input.workItem !== undefined) {
      let wi: LinkedAdoWorkItem | null;
      try {
        wi = await deps.getAdoWorkItem(project.id, input.workItem);
      } catch (err) {
        throw new ControlError(404, `work item ${input.workItem}: ${reasonOf(err)}`, undefined, {
          cause: err,
        });
      }
      if (!wi) throw new ControlError(400, `${project.name} has no Azure DevOps connection`);
      items.push(wi);
    }
    return items;
  };

  /** What `--pr` names, as its forge tells it (so it exists). */
  const existingPr = async (project: Project, task: StoredTask, ref: string | number) => {
    const pr = await prRefOf(ref, project, task, deps);
    let found: PullRequestInfo | null;
    try {
      found = await deps.getPr(project.id, pr.number);
    } catch (err) {
      throw new ControlError(404, `PR #${pr.number}: ${reasonOf(err)}`, undefined, { cause: err });
    }
    if (!found) throw new ControlError(404, `PR #${pr.number}: ${project.name} has no such PR`);
    const { title, url, state } = found;
    return { pr, snapshot: { title, url, state } };
  };

  registry.register(
    defineCapability({
      name: 'tasks.list',
      summary:
        "List Dash tasks with their state (idle, working, waiting, error, stopped or needs-trust). An agent inside a task sees itself, the tasks under it and the tasks it created; Dash's orchestrator sees every project's. Archived tasks are left out unless includeArchived is set. A long pendingPrompt is cut short; `dashctl tasks get` has all of it.",
      input: z.object({
        projectId: z.string().optional().describe('Only tasks of this project'),
        includeArchived: z.boolean().optional(),
      }),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      target: { projectId: 'projectId' },
      handler: async (ctx, input) => {
        const projectIds = input.projectId ? [input.projectId] : [...ctx.scope.visibleProjectIds];
        return projectIds
          .flatMap((id) => deps.getTasks(id))
          .filter((t) => ctx.scope.canSeeTask(t))
          .filter((t) => input.includeArchived || t.archivedAt == null)
          .map((task) => {
            const listed = view(task);
            return { ...listed, pendingPrompt: inShort(listed.pendingPrompt) };
          });
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.get',
      summary:
        "Get one task: its name, branch, worktree path, state, what it waits for, its messageAddress (see `dashctl tasks wake`), the PRs linked to it beyond its branch's own (linkedPrs: provider and number), pendingPrompt (a prompt no session has been given yet, which goes with the task's next start; `dashctl tasks drop-prompt` drops it), remoteControl (wanted: what was asked, null for the person's own Claude Code default; state: on; connecting; off, which with wanted true and a session running means that Claude Code refused or lost it; or unknown, when Dash can't read whether it is on, so it may be; url: its claude.ai link while on), and what its running session holds and has started (memoryBytes, null without a reading, and processes, as in `dashctl system get`).",
      input: taskIdInput,
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: true,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        const [taskView, usage] = await Promise.all([fullView(task), usageOf(task.id)]);
        return { ...taskView, ...usage };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.create',
      summary:
        "Create a Dash task (by default a new git worktree on a new branch; in a project without git, in its folder) and start its Claude Code session with the prompt. A task's own new task goes under it, or beside it when it is itself under a main task (`parentTaskId`), whose agent then sees and steers it too. A linked issue or work item goes into the task's context and gets a comment naming the task's branch, as in Dash's New Task dialog; a new branch pushed with pushRemote is also linked on the GitHub issue. A work item Azure DevOps can't answer for (an outage, a timeout) is linked by its id alone, without its text, and one that isn't the project's is left out; a connection to fix (a token, an az login) fails the create. Returns the task, session: 'started', or 'needs-trust' when a person must accept Claude Code's trust prompt for the folder in Dash first, and the ids of the work items linked without their text (unreadWorkItems) and left out (leftOutWorkItems); `dashctl tasks link` links one again once Azure DevOps answers. bypassPermissions is not allowed. If nobody will watch the task, pass denyInsteadOfPrompting, or it can wait on a question or permission prompt until a person answers in Dash.",
      input: z.object({
        projectId: z
          .string()
          .describe(
            "From `dashctl projects list`; an agent in a task can only use its own project, Dash's orchestrator any it sees",
          ),
        name: z.string().trim().min(1).max(200),
        prompt: z
          .string()
          .optional()
          .describe(
            "The task's first message: submitted once, not re-sent after /clear or /compact",
          ),
        kind: z
          .enum(['new-branch', 'existing-branch', 'in-place'])
          .optional()
          .describe(
            'new-branch (default in a git project): a worktree on a new branch. existing-branch: a worktree on `--branch`. in-place (default in a project without git): run in the project folder, checking out `--branch` (default: the one checked out now; without git, as it is).',
          ),
        baseRef: z
          .string()
          .optional()
          .describe("new-branch only: the ref to branch from (default: the project's base ref)"),
        branch: branchName
          .optional()
          .describe('existing-branch and in-place: the branch (local, or on origin)'),
        pushRemote: z
          .boolean()
          .optional()
          .describe('new-branch only: push the new branch to the remote (default false)'),
        model: taskModelSchema.optional(),
        permissionMode: permissionModeSchema.exclude(['bypassPermissions']).optional(),
        dashAccess: z
          .boolean()
          .optional()
          .describe("Let the new task's agent use Dash too (default: the project's setting)"),
        effort: taskEffortSchema
          .optional()
          .describe("claude --effort for the session (default: Dash's Settings → Claude)"),
        agent: agentNameSchema
          .optional()
          .describe(
            'Run the session as this custom agent (claude --agent), one of the project, the user, an enabled plugin or a plugin the task loads with --plugin-dir in --extra-args (named <plugin>:<agent>, the plugin name from its .claude-plugin/plugin.json); fixed for the task',
          ),
        ...launchInputs,
        protected: protectedInput,
        under: z
          .string()
          .optional()
          .describe(
            "The id of the main task it goes under: an open task of the project that is under none itself. Only for an orchestrator: a task's own goes under its main task by itself",
          ),
        ...linkInputs,
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['name'], stdin: 'prompt', paths: ['addDir'] },
      readOnly: false,
      target: { projectId: 'projectId' },
      handler: async (ctx, input) => {
        const project = deps.getProject(input.projectId);
        if (!project) throw new ControlError(404, 'project not found');
        const defaults = deps.taskDefaults(project.path);
        const kind = input.kind ?? (project.isGitRepo ? 'new-branch' : 'in-place');
        const env = envOf(input.env)?.env;
        assertLaunchOptions(ctx.caller, { extraArgs: input.extraArgs, env }, 'Task settings');
        assertCanSetProtected(input.protected);
        if (input.under !== undefined && !ctx.scope.roles.has('orchestrator')) {
          throw new ControlError(
            403,
            "only an orchestrator names --under: a task's own goes under its main task by itself",
          );
        }
        if (input.agent) {
          // The task's own --plugin-dir plugins count: its extra arguments, or
          // the project's default when it gives none (as createTask resolves them).
          const pluginDirs = pluginDirsOf(input.extraArgs ?? defaults?.extraArgs);
          const known = (await deps.listAgents(project, pluginDirs)).map((a) => a.name);
          if (!known.includes(input.agent)) {
            throw new ControlError(
              400,
              `no agent ${JSON.stringify(input.agent)} in ${project.name}: ${known.length > 0 ? `its agents are ${known.join(', ')}` : 'it has none'}`,
            );
          }
        }

        const base = {
          projectId: project.id,
          name: input.name,
          // Else the project's default — but never bypassPermissions (one agent
          // must not start another with every permission prompt off).
          permissionMode: withoutBypass(input.permissionMode ?? defaults?.permissionMode),
          model: input.model ?? 'default',
          // A one-shot instruction; the project's context prompt stays context,
          // re-injected on /clear and /compact.
          initialPrompt: input.prompt,
          contextPrompt: defaults?.contextPrompt,
          dashAccess: input.dashAccess,
          // undefined → the project's own defaults (config.local.json), as in the dialog.
          extraArgs: input.extraArgs,
          addDirs: input.addDir,
          effort: input.effort ?? null,
          agent: input.agent ?? null,
          env,
          denyInsteadOfPrompting: input.denyInsteadOfPrompting,
          protected: input.protected,
          remoteControl: input.remoteControl,
          parentTaskId: input.under,
        } as const;

        let createInput: CreateTaskInput;
        if (kind === 'in-place' && !project.isGitRepo) {
          createInput = { ...base, kind: 'in-place-no-git' };
        } else {
          if (!project.isGitRepo) {
            throw new ControlError(
              400,
              `${project.name} is not a git repository; use kind in-place`,
            );
          }
          if (kind === 'new-branch') {
            const baseRef = input.baseRef ?? (await deps.resolveBaseRef(project.path));
            createInput = {
              ...base,
              kind: 'worktree-new-branch',
              baseRef,
              pushRemote: input.pushRemote ?? false,
            };
          } else {
            let branch = input.branch;
            if (!branch && kind === 'in-place') {
              // The live HEAD: project.gitBranch is only what it was when the
              // project was added, and checking that out would move the folder.
              branch = (await deps.currentBranch(project.path)) ?? undefined;
              if (!branch) {
                throw new ControlError(
                  400,
                  `${project.name} is on a detached HEAD; pass the branch to check out`,
                );
              }
            } else if (!branch) {
              throw new ControlError(400, `${kind} needs a branch`);
            } else if (!(await deps.branchExists(project.path, branch))) {
              throw new ControlError(400, `${project.name} has no branch ${branch}`);
            }
            createInput = {
              ...base,
              kind: kind === 'existing-branch' ? 'worktree-existing' : 'in-place-checkout',
              branch,
            };
          }
        }

        const picked: LinkedItem[] = [];
        if (input.issue !== undefined) picked.push(await fetchIssue(project, input.issue));
        if (input.workItem !== undefined) picked.push(workItemRef(project, input.workItem));
        let linking: { items: LinkedItem[] } & LinkedItemsShortfall = {
          items: [],
          unread: [],
          refused: [],
        };
        if (picked.length > 0) {
          try {
            linking = await deps.readLinkedItems(project.id, picked);
          } catch (err) {
            throw new ControlError(
              404,
              `work item ${input.workItem}: ${reasonOf(err)}`,
              undefined,
              { cause: err },
            );
          }
        }
        if (linking.items.length > 0) createInput = { ...createInput, linkedItems: linking.items };
        const result = await deps.createTask(createInput, {
          startSession: true,
          source: 'api',
          createdByTaskId: ctx.caller.kind === 'task' ? ctx.caller.taskId : null,
        });
        return {
          task: view(result.task),
          session: result.session,
          unreadWorkItems: linking.unread,
          leftOutWorkItems: linking.refused,
        };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.link',
      summary:
        "Link a GitHub issue or Azure DevOps work item to a task, as Dash's New Task dialog does: its content joins the task's context (re-injected on /clear and /compact; a running session has it from its next restart, as Claude Code reads the task's settings file (--settings) only when a session starts: dashctl tasks restart gives it now; nothing is sent to the session now), and the item gets a comment naming the task's branch. The branch isn't linked on the GitHub issue, since that would push it. --pr links a PR of the project's repository, which Dash then shows with the task beside its branch's own (a PR the task's session opens with gh pr create or az repos pr create is linked by itself, once that command prints it, also when a later command of its chain fails). An item already linked is left as it is. Returns the task.",
      input: z.object({
        taskId: z.string().describe('The task id'),
        ...linkInputs,
        pr: prInput.optional(),
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        assertNotArchived(task);
        if (input.issue === undefined && input.workItem === undefined && input.pr === undefined) {
          throw new ControlError(400, 'pass --issue, --work-item or --pr');
        }
        const project = deps.getProject(task.projectId);
        if (!project) throw new ControlError(404, 'project not found');
        const pr = input.pr === undefined ? null : await existingPr(project, task, input.pr);
        const items = await fetchLinkedItems(project, input);
        if (pr) deps.linkPr(task.id, pr.pr, pr.snapshot);
        return fullView(items.length > 0 ? await deps.linkItems(task.id, items) : task);
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.unlink',
      summary:
        "Unlink a PR from a task (one its session opened, or one linked with tasks link --pr): Dash no longer shows it with the task. It takes only --pr: a linked issue or work item can't be unlinked. Returns the task.",
      input: z.object({ taskId: z.string().describe('The task id'), pr: prInput }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        const project = deps.getProject(task.projectId);
        if (!project) throw new ControlError(404, 'project not found');
        const pr = await prRefOf(input.pr, project, task, deps);
        if (!deps.unlinkPr(task.id, pr)) {
          throw new ControlError(404, `PR #${pr.number} isn't linked to ${task.name}`);
        }
        return fullView(task);
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.wait',
      summary:
        'Wait until a task is idle, waiting for a person, not working, or changes state, for up to --timeout-sec seconds (max 110). Returns the task and timedOut: true when the time ran out; call again to keep waiting.',
      input: z.object({
        taskId: z.string(),
        until: z.enum(['idle', 'waiting', 'not-working', 'change']),
        timeoutSec,
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: true,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const initial = await freshView(taskOrThrow(input.taskId));
        if (input.until !== 'change' && matchesUntil(input.until, initial, initial)) {
          return { task: initial, timedOut: false };
        }
        return new Promise<{ task: TaskView; timedOut: boolean }>((resolve, reject) => {
          let latest = initial;
          let settled = false;
          const settle = (fn: () => void) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            unsubscribe();
            fn();
          };
          const unsubscribe = deps.onActivityChange(() => {
            const task = deps.getTask(input.taskId);
            if (!task) {
              settle(() => reject(new ControlError(404, 'task not found')));
              return;
            }
            latest = view(task);
            if (matchesUntil(input.until, latest, initial)) {
              settle(() => resolve({ task: latest, timedOut: false }));
            }
          });
          const timer = setTimeout(
            () => settle(() => resolve({ task: latest, timedOut: true })),
            input.timeoutSec * 1000,
          );
        });
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.watch',
      summary:
        'Watch tasks until stopped, printing a JSON line per change; meant to run in the background. Without a task id it watches every task you can see (or one project\'s with --project), and picks up new ones. First a {"event":"task","task":…} line per task with its current view (as tasks get gives it), then another whenever a task\'s view changes (state, detail, messageAddress, …), and {"event":"removed","taskId":…} when a task is archived or deleted. A task you messaged with `tasks message` since the watch started gives {"event":"reply","taskId":…,"messageId":…,"queued":…,"text":…} once it has answered (as `tasks reply` gives it). A task you messaged that has Dash access can reach you later with `dashctl tasks notify`: {"event":"notice","taskId":…,"inReplyTo":…,"text":…,"sentAt":…}, where inReplyTo is the messageId `tasks message` gave you. A watch gets notices only from tasks it sees (with --project or a task id, only those). Every outside orchestrator is the same sender to Dash, so each of their watches gets the notice; inReplyTo tells you yours. A notice sent while no watch of yours saw the task was held: your next watch that sees it prints it first. Watching one task, the stream ends after its removed line; otherwise it runs until killed or Dash quits. It ends with an {"error":…} line once your access to Dash is turned off.',
      input: z.object({
        taskId: z.string().optional().describe('Watch only this task'),
        projectId: z.string().optional().describe("Only this project's tasks"),
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: true,
      stream: true,
      target: { taskId: 'taskId', projectId: 'projectId' },
      handler: async (ctx, input, stream) => {
        const { taskId, projectId } = input;
        if (taskId && projectId)
          throw new ControlError(400, 'give a task id or --project, not both');
        if (taskId) assertNotArchived(taskOrThrow(taskId));
        // The caller's scope now, not at the call's start: a watch outlives
        // the moment it was allowed, and ends once its access is gone.
        const read = (): Map<string, TaskView> => {
          const scope = ctx.rescope();
          const found = taskId
            ? [deps.getTask(taskId)]
            : (projectId ? [projectId] : [...scope.visibleProjectIds]).flatMap((id) =>
                deps.getTasks(id),
              );
          return new Map(
            found
              .filter((t): t is StoredTask => !!t && t.archivedAt == null && scope.canSeeTask(t))
              .map((t) => [t.id, view(t)]),
          );
        };
        // A `reply` line when a messaged task has stopped working; only replies
        // to messages sent after the watch started (this watch's own record).
        const reported = new Set(
          [...read().keys()].flatMap((id) =>
            deps.messages.taskMessages(id).map((m) => m.messageId),
          ),
        );
        const replySource: TaskWatchSource = (watch) => {
          // One read per task at a time (else a burst of checks reads the same
          // reply twice before either marks it reported); a check arriving
          // meanwhile runs once more after it.
          const running = new Set<string>();
          const again = new Set<string>();
          const run = (id: string) => {
            if (running.has(id)) return void again.add(id);
            running.add(id);
            void replies
              .pendingReplies(id, reported)
              .then(
                (found) => {
                  for (const r of found) watch.emit({ event: 'reply', taskId: id, ...r });
                },
                (err) => caught('control.pendingReplies', err, 'a reply was not read'),
              )
              .finally(() => {
                running.delete(id);
                if (again.delete(id) && !watch.ended()) run(id);
              });
          };
          return (watched) => {
            for (const [id, task] of watched) {
              if (task.state !== 'working' && task.state !== 'waiting') run(id);
            }
          };
        };
        // A `notice` line for each notice a task this watch sees sends this
        // caller with `tasks notify` (taskNotices.ts has the delivery rule):
        // live as it's sent, or, held while no watch saw the task, on a check.
        const sender = callerString(ctx.caller);
        const noticeSource: TaskWatchSource = (watch) => {
          let watched: ReadonlyMap<string, TaskView> = new Map();
          const emit = (n: TaskNotice) => watch.emit({ event: 'notice', ...n });
          /** Watched at the last check, and still in the caller's scope now. */
          const sees = (id: string): boolean => {
            if (!watched.has(id)) return false;
            const task = deps.getTask(id);
            try {
              return !!task && task.archivedAt == null && ctx.rescope().canSeeTask(task);
            } catch {
              return false; // access gone: the watch's next check ends it
            }
          };
          watch.onEnded(
            deps.notices.listenForNotices(sender, (n) => {
              if (watch.ended() || !sees(n.taskId)) return false;
              emit(n);
              return true;
            }),
          );
          return (now) => {
            watched = now;
            for (const n of deps.notices.takeHeldNotices(sender, (h) => now.has(h.taskId))) emit(n);
          };
        };
        await watchTasks(
          {
            read,
            single: !!taskId,
            subscriptions: [deps.onActivityChange, deps.onTasksChange],
            pollMs: WATCH_POLL_MS,
            sources: [replySource, noticeSource],
          },
          stream,
        );
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.output',
      summary:
        "Read what a task's Claude Code session shows: the last `--lines` lines of its terminal as plain text.",
      input: z.object({
        taskId: z.string(),
        lines: z.number().int().min(1).max(400).default(100),
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: true,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        if (!task.jobId) throw new ControlError(409, `${task.name} has no session yet`);
        const bytes = await deps.readLogs(task);
        const mirror = deps.createMirror(OUTPUT_COLS, OUTPUT_ROWS);
        try {
          mirror.write(bytes);
          return { text: await mirror.toPlainText(input.lines) };
        } finally {
          mirror.dispose();
        }
      },
    }),
  );

  /** Start the task's session and wait until it is in Claude Code's registry
   *  with a socket; `isUp` false when `deadline` passed first. */
  const startAndWait = async (task: StoredTask, deadline: number) => {
    const started = await deps.startSession(task.id);
    if ('needsTrust' in started) throw new ControlError(409, view(task).detail!);
    // Its row as the start left it, which says the account the job is in.
    const running = { ...(deps.getTask(task.id) ?? task), jobId: started.jobId };
    const ready = (): boolean => !!deps.getLiveSessions()(running)?.messagingSocketPath;
    while (!ready()) {
      if (Date.now() >= deadline) return { isUp: false, ...promptNotSent(started) };
      await sleep(WAKE_POLL_MS);
    }
    return { isUp: true, ...promptNotSent(started) };
  };

  registry.register(
    defineCapability({
      name: 'tasks.wake',
      summary:
        "Make sure a task's Claude Code session is running: returns at once if it is, otherwise starts it and returns once it is up (with `promptNotSent` as `dashctl tasks restart` gives it), for up to --timeout-sec seconds (max 110; timedOut: true when the time ran out, call again). The start sends no message, but for a prompt Claude hasn't read yet (its create or restart said the session did not start, or the session ended first): that one goes with it. To message a task, use `dashctl tasks message`, which wakes it itself. Your own SendMessage to the task's messageAddress also works, but a task whose messaging is needs-approval (bypassPermissions) holds it until a person delivers it in Dash, and a stopped task's old address fails (ENOENT). Refused while the task needs the trust prompt or is archived. A task cannot wake itself.",
      input: z.object({ taskId: z.string(), timeoutSec }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      allowSelf: false,
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        assertNotArchived(task);
        const current = await freshView(task);
        if (current.state === 'needs-trust') throw new ControlError(409, current.detail!);
        if (current.messageAddress) return { task: current, timedOut: false };

        // No message of its own: the caller's is the task's next turn.
        const { isUp, ...told } = await startAndWait(task, Date.now() + input.timeoutSec * 1000);
        return { task: view(taskOrThrow(task.id)), timedOut: !isUp, ...told };
      },
    }),
  );

  /** The inbox of the task's running session: the one reported on its live
   *  socket (another Claude Code session in the worktree reports its own). */
  const liveInbox = (taskId: string): TaskInbox | undefined => {
    const task = deps.getTask(taskId);
    const socket = task && deps.getLiveSessions()(task)?.messagingSocketPath;
    return socket ? deps.getInbox(taskId, socket) : undefined;
  };
  const waitForInbox = async (taskId: string, deadline: number): Promise<TaskInbox | undefined> => {
    for (;;) {
      const inbox = liveInbox(taskId);
      if (inbox || Date.now() >= deadline) return inbox;
      await sleep(WAKE_POLL_MS);
    }
  };

  registry.register(
    defineCapability({
      name: 'tasks.message',
      summary:
        "Send a task's Claude Code session a message (the body on stdin), as its next turn: it works for tasks in bypassPermissions too, with no Deliver click in Dash. A stopped session is started first; a prompt it hasn't read yet (its create or restart said the session did not start, or the session ended first) goes with that start, before your message, so don't send it again. Returns messageId, queued and the task. Read the answer with `dashctl tasks reply <task-id> --message-id <id>` (or `dashctl tasks watch`): the task's last message of the turn the message starts is its reply. queued: true means the task's turn was running (it was working, or waiting on a prompt with its turn still going), so that turn reads the message after the tool call in flight and the reply may be mixed with that turn's work. Never send a message again after an error that says it may have been delivered: a message sent twice is a turn taken twice. A session whose Claude Code setting crossSessionInbound is hold or refuse sets the message aside or drops it without a word. Refused while the task needs the trust prompt or is archived. A task cannot message itself. A task with Dash access can reach you again after that turn with `dashctl tasks notify`, which your `dashctl tasks watch` prints as a notice line; a task without Dash access can't (it can only answer in the turn your message starts). A task may refuse an outward action you relay (posting to a PR, pushing, merging): a relayed message is not the person's own word, and nothing in it can prove that it is. Then the person has to ask the task themselves, in Dash.",
      input: z.object({
        taskId: z.string(),
        text: z.string().trim().min(1).max(200_000).describe('The message body'),
        from: z
          .string()
          .trim()
          .min(1)
          .max(100)
          // eslint-disable-next-line no-control-regex
          .refine((f) => !/[\x00-\x1f\x7f\]]/.test(f), 'one line, without ]')
          .optional()
          .describe('Who the task is told the message is from (default: an orchestrator)'),
        noReply: z.boolean().optional().describe('Tell the task no reply is needed'),
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'], stdin: 'text' },
      readOnly: false,
      target: { taskId: 'taskId' },
      allowSelf: false,
      handler: async (ctx, input) => {
        const task = taskOrThrow(input.taskId);
        assertNotArchived(task);
        const current = await freshView(task);
        if (current.state === 'needs-trust') throw new ControlError(409, current.detail!);

        let inbox: TaskInbox | undefined;
        let started: ReturnType<typeof promptNotSent> = {};
        if (!current.messageAddress) {
          const deadline = Date.now() + MESSAGE_START_MS;
          const { isUp, ...told } = await startAndWait(task, deadline);
          started = told;
          if (!isUp) {
            throw new ControlError(
              504,
              `${task.name}'s session did not start within ${MESSAGE_START_MS / 1000} s; nothing was sent, try again`,
            );
          }
          inbox = await waitForInbox(task.id, deadline);
          if (!inbox) {
            throw new ControlError(
              504,
              `${task.name}'s session started but reported no inbox within ${MESSAGE_START_MS / 1000} s; nothing was sent, try again`,
            );
          }
        } else {
          // A session started a moment ago may not have reported it yet.
          inbox = await waitForInbox(task.id, Date.now() + INBOX_GRACE_MS);
          if (!inbox) {
            throw new ControlError(
              409,
              `no inbox known yet for ${task.name}: run \`dashctl tasks restart ${task.id}\` (same conversation) and try again`,
            );
          }
        }

        const queued =
          view(taskOrThrow(task.id)).state === 'working' || deps.isTurnRunning(task.id);
        const messageId = `m_${randomBytes(4).toString('hex')}`;
        const sender = ctx.caller.kind === 'task' ? deps.getTask(ctx.caller.taskId) : undefined;
        const from =
          input.from ?? (sender ? `task "${sender.name}" (${sender.id})` : 'an orchestrator');
        const noReply = input.noReply === true;
        // A task with Dash access can answer later too, with `tasks notify`.
        const header = messageHeader({ from, messageId, noReply, notify: task.dashAccess });
        const text = `${header}\n\n${input.text}`;
        try {
          await deps.postToInbox(inbox, text);
        } catch (err) {
          deps.dropInbox(task.id, inbox.socket);
          const reason = reasonOf(err);
          if (deps.isUndelivered(err)) {
            throw new ControlError(502, `${reason}; nothing was sent`, undefined, { cause: err });
          }
          throw new ControlError(
            502,
            `${reason}. It may have been delivered: don't send it again, check \`dashctl tasks output ${task.id}\``,
            undefined,
            { cause: err },
          );
        }
        deps.messages.recordTaskMessage(task.id, {
          messageId,
          sentAt: Date.now(),
          queued,
          noReply,
          transcriptPath: inbox.transcriptPath,
        });
        deps.notices.rememberReturnAddress(task.id, messageId, callerString(ctx.caller));
        return { messageId, queued, task: view(taskOrThrow(task.id)), ...started };
      },
    }),
  );

  const replies = createReplyReader(deps);

  registry.register(
    defineCapability({
      name: 'tasks.reply',
      summary:
        "Read a task's reply to a message sent with `dashctl tasks message`: its last message of the turn the message started. status is done once the task has stopped working and has answered, else pending (text is what it has written so far, or null). Message ids are kept in memory until Dash restarts.",
      input: z.object({
        taskId: z.string(),
        messageId: z.string().describe('From `dashctl tasks message`'),
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: true,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        const record = deps.messages.findTaskMessage(task.id, input.messageId);
        if (!record) {
          throw new ControlError(
            404,
            `no message ${input.messageId} to ${task.name}: message ids are kept in memory until Dash restarts`,
          );
        }
        const reply = await replies.replyTo(task, record);
        return { messageId: record.messageId, queued: record.queued, ...reply };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.notify',
      summary:
        'Reach whoever sent you a message with `dashctl tasks message`, after that turn has ended (a review came in, a build failed): --to is the message\'s id, from its `[Message from … via Dash · id …]` header, and the text goes on stdin. Each `dashctl tasks watch` the sender runs that sees your task prints it as a {"event":"notice","taskId":…,"inReplyTo":…,"text":…,"sentAt":…} line. When none does, Dash holds it for the sender\'s next watch that sees your task and shows the person a notification in Dash (it is not kept in your task); delivered: false says so. A message\'s id works until Dash restarts (the last 500 per task).',
      input: z.object({
        to: z.string().describe('The id of a message you were sent, from its header'),
        text: z.string().trim().min(1).max(20_000).describe('The notice'),
      }),
      callers: ['task'],
      cli: { stdin: 'text' },
      readOnly: false,
      handler: async (ctx, input) => {
        if (ctx.caller.kind !== 'task') throw new ControlError(403, 'only a task sends notices');
        const task = taskOrThrow(ctx.caller.taskId);
        const sender = deps.notices.returnAddress(task.id, input.to);
        if (!sender) {
          throw new ControlError(
            404,
            `you were sent no message ${input.to}: give the id from its header (an id is forgotten when Dash restarts)`,
          );
        }
        const notice: TaskNotice = {
          taskId: task.id,
          inReplyTo: input.to,
          text: input.text,
          sentAt: Date.now(),
        };
        const delivered = deps.notices.sendNotice(sender, notice) === 'delivered';
        if (!delivered) deps.showHeldNotice(task, notice);
        return { delivered };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.open',
      summary: "Bring Dash's window to the front with the task open, for a person to look at.",
      input: taskIdInput,
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        assertNotArchived(task);
        deps.openTask(task);
        return {};
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.archive',
      summary:
        'Archive a task: its session is put to sleep and it leaves the active list; the worktree stays. Returns the task, with `mayStillRun` ({message, processes: [{pid, command}]}) when something its session started may still run. A task cannot archive itself, and no agent can archive a protected task, or a main task with open tasks under it (409): archive those first.',
      input: taskIdInput,
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      allowSelf: false,
      handler: async (_ctx, input) => {
        assertNotProtected(taskOrThrow(input.taskId), 'archive');
        const left = await deps.archiveTask(input.taskId);
        return { ...view(taskOrThrow(input.taskId)), ...mayStillRun(left) };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.restore',
      summary:
        'Restore an archived task to the active list. Returns the task; a prompt no session was given before it was archived (pendingPrompt) still goes with its next start, unless `dashctl tasks drop-prompt` drops it.',
      input: taskIdInput,
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        await deps.restoreTask(input.taskId);
        return view(taskOrThrow(input.taskId));
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.dropPrompt',
      summary:
        "Drop the prompt that waits for a task's next start (pendingPrompt in `dashctl tasks get`): its session failed to start, or needs the trust prompt first. The task starts without it then. Works for an archived task too. Returns the task and the prompt dropped. Refused (409) when none waits: a session has it already.",
      input: taskIdInput,
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      handler: async (_ctx, input) => {
        const task = taskOrThrow(input.taskId);
        const dropped = await deps.dropPendingPrompt(task.id);
        if (dropped === null) {
          throw new ControlError(
            409,
            task.pendingPrompt === null
              ? `no prompt waits for ${task.name}'s next start`
              : `${task.name}'s prompt is already with a session, so it was not dropped`,
          );
        }
        return { task: view(taskOrThrow(task.id)), dropped };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'tasks.delete',
      summary:
        "Delete a task: its session, its worktree folder and, with deleteBranch, the branch Dash created for it (locally and on the remote). Branches Dash didn't create are kept. Cannot be undone. Returns `mayStillRun` ({message, processes: [{pid, command}]}) when something its session started may still run, and `folderKept` ({path, reason, branch}) when the worktree folder could not be deleted and is still on disk; `branch` is the one that was to go and stays too, or null. Refused for a protected task, and for a main task with open tasks under it (409): archive those first.",
      input: z.object({ taskId: z.string(), deleteBranch: z.boolean().optional() }),
      callers: ['orchestrator'],
      cli: { args: ['taskId'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      allowSelf: false,
      handler: async (_ctx, input) => {
        assertNotProtected(taskOrThrow(input.taskId), 'delete');
        const deleteBranch = input.deleteBranch === true;
        const { left, folderKept } = await deps.deleteTask(input.taskId, {
          deleteWorktreeDir: true,
          deleteLocalBranch: deleteBranch,
          deleteRemoteBranch: deleteBranch,
        });
        return { ...mayStillRun(left), ...(folderKept && { folderKept }) };
      },
    }),
  );

  /** Restarts queued with --when-idle, by task: the unsubscribe of each. */
  const queuedRestarts = new Map<string, () => void>();
  /** A turn still runs (or waits on a person): a restart now would cut it. */
  const midTurn = (state: TaskApiState) => state === 'working' || state === 'waiting';

  registry.register(
    defineCapability({
      name: 'tasks.restart',
      summary:
        "Restart a task's Claude Code session: by default the same conversation in a fresh process, so it picks up changed settings; with --fresh a new conversation in the same task, worktree, name and launch settings. --prompt is sent as the new session's first message. An earlier prompt the session hasn't read yet goes with the new session, before --prompt in the same message; with --fresh it is dropped. Where either is a slash command they can't share a message: refused (409), nothing restarted; `dashctl tasks drop-prompt` drops one no session has been given yet. Where one doesn't go along, the answer has `promptNotSent` ({why, message, text}): why is dropped, or unsure where Dash can't tell whether Claude read it. With --when-idle the restart waits for the task's turn and its running subagents to end (idle, error or asleep), but not for background shell commands or monitors: it returns {queued: true} at once, and a newer queued restart of the task replaces it; without it, returns the task. A task can restart itself only with --when-idle, since a restart now would cut its own call. Every restart cuts what the session still runs, background commands included. The scratchpad's files move to the new session's, a moment after it starts: name one as $CLAUDE_JOB_DIR/tmp/<name>, since the folder's absolute path can change.",
      input: z.object({
        taskId: z.string().describe('The task id'),
        fresh: z
          .boolean()
          .optional()
          .describe('Start a new conversation instead of resuming the current one'),
        prompt: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            "The new session's first message, as given (e.g. 'Resume: read HANDOFF.md at the root of this checkout.'); - reads stdin",
          ),
        whenIdle: z
          .boolean()
          .optional()
          .describe(
            "Restart once the task's current turn and its running subagents end instead of now, returning {queued: true} at once (needed to restart yourself)",
          ),
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'], stdin: 'prompt' },
      readOnly: false,
      target: { taskId: 'taskId' },
      handler: async (ctx, input) => {
        const task = taskOrThrow(input.taskId);
        assertNotArchived(task);
        const self = ctx.caller.kind === 'task' && ctx.caller.taskId === task.id;
        if (self && !input.whenIdle) {
          throw new ControlError(
            403,
            'a task can restart itself only with --when-idle: a restart now would cut the call making it',
          );
        }
        const opts = { fresh: input.fresh, prompt: input.prompt };
        if (!input.whenIdle) {
          const restarted = await deps.restartSession(task.id, opts);
          return { ...view(taskOrThrow(task.id)), ...promptNotSent(restarted) };
        }
        if (input.prompt && !input.fresh) await deps.assertTakesPrompt(task.id, input.prompt);
        queuedRestarts.get(task.id)?.();
        queuedRestarts.delete(task.id);
        // Yourself: always queued, since your own call is a turn even before
        // a hook has said so.
        if (!self && !midTurn(view(task).state)) {
          const restarted = await deps.restartSession(task.id, opts);
          return {
            queued: false,
            task: view(taskOrThrow(task.id)),
            ...promptNotSent(restarted),
          };
        }
        // Both run only from a later activity change (or a newer queued restart).
        const cancel = () => {
          unsubscribe();
          if (queuedRestarts.get(task.id) === cancel) queuedRestarts.delete(task.id);
        };
        // The turn to wait out: the one running now, or (yourself, before a
        // hook has marked it) the next one seen.
        let seenTurn = midTurn(view(task).state);
        const unsubscribe = deps.onActivityChange(() => {
          const now = deps.getTask(task.id);
          if (now && midTurn(view(now).state)) {
            seenTurn = true;
            return;
          }
          if (now && !seenTurn && !now.archivedAt) return;
          cancel();
          if (!now || now.archivedAt) return;
          deps
            .restartSession(task.id, { ...opts, isQueued: true })
            .catch((err) =>
              caught('control.queuedRestart', err, `queued restart of ${task.id} failed`),
            );
        });
        queuedRestarts.set(task.id, cancel);
        return { queued: true, task: view(task) };
      },
    }),
  );
  registry.register(
    defineCapability({
      name: 'tasks.configure',
      summary:
        "Change how a task's Claude Code session launches, as Task settings does: its effort, extra folders (--add-dir), extra arguments, env vars (--env to set, --unset to remove; their values are never shown), whether it denies instead of prompting and whether Remote Control is on; and --protected. Only what is given changes. A task with a session restarts it at once, cutting its turn, to resume the same conversation with the launch settings (protecting it needs no restart). Returns the task and whether it restarted, with `promptNotSent` as `dashctl tasks restart` gives it. A task cannot configure itself.",
      input: z.object({
        taskId: z.string().describe('The task id'),
        effort: z
          .enum([...TASK_EFFORTS, 'default'])
          .optional()
          .describe("claude --effort; default goes back to Dash's Settings → Claude"),
        addDir: launchInputs.addDir.describe(
          "The task's folders (claude --add-dir), all of them: repeat for more, --add-dir '' for none",
        ),
        extraArgs: launchInputs.extraArgs.describe(
          "The task's own claude flags, as one shell-quoted line; '' for none. Flags Dash sets itself are refused",
        ),
        env: launchInputs.env.describe(
          "An env var to set, KEY=VALUE; repeat for more. The task's other vars keep their values; --env '' drops them first, alone to remove them all or with KEY=VALUE to replace them. Dash's own keys, ANTHROPIC_*, CLAUDE_CODE_* and credentials are refused, and from a task also keys that make a program run code (NODE_OPTIONS, LD_*, GIT_SSH_COMMAND, EDITOR, …)",
        ),
        unset: z
          .array(z.string())
          .optional()
          .describe('An env var to remove from the task, by name; repeat for more'),
        denyInsteadOfPrompting: launchInputs.denyInsteadOfPrompting,
        remoteControl: launchInputs.remoteControl,
        protected: protectedInput,
      }),
      callers: ['orchestrator', 'task'],
      cli: { args: ['taskId'], paths: ['addDir'] },
      readOnly: false,
      target: { taskId: 'taskId' },
      allowSelf: false,
      handler: async (ctx, input) => {
        const task = taskOrThrow(input.taskId);
        assertNotArchived(task);
        const launchOptions: Partial<TaskLaunchOptions> = {};
        if (input.effort !== undefined)
          launchOptions.effort = input.effort === 'default' ? null : input.effort;
        if (input.addDir !== undefined) launchOptions.addDirs = normalizeAddDirs(input.addDir);
        if (input.extraArgs !== undefined) {
          launchOptions.extraArgs = input.extraArgs.trim() || null;
        }
        const given = envOf(input.env);
        const env = envChange(task.env, given, input.unset);
        if (env !== undefined) launchOptions.env = env;
        if (input.denyInsteadOfPrompting !== undefined) {
          launchOptions.denyInsteadOfPrompting = input.denyInsteadOfPrompting;
        }
        assertLaunchOptions(
          ctx.caller,
          { extraArgs: launchOptions.extraArgs, env: given?.env },
          'Task settings',
        );
        assertCanSetProtected(input.protected);
        const relaunch = Object.keys(launchOptions).length > 0;
        const { remoteControl } = input;
        const saves = relaunch || input.protected !== undefined;
        if (!saves && remoteControl === undefined) {
          throw new ControlError(
            400,
            'nothing to change: give --effort, --add-dir, --extra-args, --env, --unset, --deny-instead-of-prompting, --remote-control or --protected',
          );
        }
        if (saves) {
          // One write: a refused env write changes nothing, the protection included.
          deps.updateTask(task.id, {
            launchOptions: relaunch ? launchOptions : undefined,
            protected: input.protected,
          });
        }
        const started =
          relaunch || remoteControl !== undefined
            ? // Like Task settings: a session (live or parked) holds the old flags.
              await deps.relaunchSession(task.id, { remoteControl }).catch((err: unknown) => {
                const isDropped =
                  remoteControl !== undefined &&
                  deps.getRemoteControl(task.id).wanted !== remoteControl;
                throw new IpcError(
                  `${reasonOf(err)}\n${keptText({ saves, isDropped })}`,
                  err instanceof IpcError ? err.code : 'UNKNOWN',
                  { cause: err },
                );
              })
            : null;
        return {
          task: view(taskOrThrow(task.id)),
          restarted: !!started && 'jobId' in started,
          ...promptNotSent(started),
        };
      },
    }),
  );
}

/** What tasks.reply and the watch's reply lines read the transcript with. */
type ReplyDeps = Pick<
  TaskCapabilityDeps,
  | 'getTask'
  | 'getActivity'
  | 'getActivityTiming'
  | 'getStatusLine'
  | 'getUntrustedRoot'
  | 'getRemoteControl'
  | 'getLiveSessions'
  | 'messageAddress'
  | 'messages'
  | 'transcriptPathFor'
  | 'readTranscript'
>;

export interface MessageReply {
  status: 'pending' | 'done';
  text: string | null;
}

/** Replies to messages sent with tasks.message, read from the task's transcript.
 *  `pendingReplies` is for a watch: with that watch's set of reported message
 *  ids, it returns each finished reply not in the set and adds it. */
export function createReplyReader(deps: ReplyDeps) {
  const replyTo = async (
    task: StoredTask,
    record: { messageId: string; transcriptPath: string | null },
  ): Promise<MessageReply> => {
    const read = async (file: string | null) => (file ? deps.readTranscript(file) : null);
    // Gone from where it was, the conversation has moved to another account.
    const jsonl = (await read(record.transcriptPath)) ?? (await read(deps.transcriptPathFor(task)));
    const { text } = jsonl ? replyAfterMessage(jsonl, record.messageId) : { text: null };
    const state = toTaskView(task, viewSources(deps)).state;
    // Waiting for a person is a turn not finished yet.
    const done = text !== null && state !== 'working' && state !== 'waiting';
    return { status: done ? 'done' : 'pending', text };
  };

  const pendingReplies = async (
    taskId: string,
    reported: Set<string>,
  ): Promise<Array<{ messageId: string; queued: boolean; text: string }>> => {
    const task = deps.getTask(taskId);
    if (!task) return [];
    const out: Array<{ messageId: string; queued: boolean; text: string }> = [];
    for (const record of deps.messages.taskMessages(taskId)) {
      if (record.noReply || reported.has(record.messageId)) continue;
      const reply = await replyTo(task, record);
      if (reply.status !== 'done') continue;
      reported.add(record.messageId);
      out.push({ messageId: record.messageId, queued: record.queued, text: reply.text! });
    }
    return out;
  };

  return { replyTo, pendingReplies };
}
