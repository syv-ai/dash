import * as path from 'path';
import {
  accountsService,
  conversationExists,
  currentSessionId,
  claudeBillingService,
  contextUsageService,
  findClaudePath,
  findLatestSessionId,
  latestConversation,
  isClaudeVersionAtLeast,
  requireSupportedClaude,
  buildClaudeEnv,
  homeOf,
  jobOf,
  keyOf,
  refOf,
  buildSessionEnv,
  getDefaultEffort,
  isWorkspaceTrusted,
  removeLegacyFolderHooks,
  preGrantsProjectMcp,
  setCommitAttributionValue,
  sessionAttribution,
  buildTaskHooks,
  taskContextHook,
  CLI_PROBE_TIMEOUT_MS,
  type ClaudeHome,
  type ClaudeJob,
} from '@main/services/claude';
import { loadWorkspaceConfig } from '@main/services/projects';
import { app, type WebContents } from 'electron';
import { devMemoryLog } from '@main/utils/devMemoryLog';
import { errorResponse, IpcError } from '@main/utils/errors';
import { samePath } from '@main/utils/samePath';
import { TASK_TAG, taskTag } from '@main/utils/taskTag';
import { telemetryService } from '@main/services/telemetry';
import { activityMonitor } from './ActivityMonitor';
import { createBannerFilter } from './bannerFilter';
import { commandPriorityService } from './CommandPriorityService';
import { cpuBudgetService } from './CpuBudgetService';
import { remoteControlService } from './RemoteControlService';
import { ptyRegistry, type PtyRegistry } from './PtyRegistry';
import { supervisorService, DispatchError, type CliCall, type GivenJob } from './SupervisorService';
import {
  createSessionOps,
  StartDeadlineError,
  SupersededStartError,
  withDeadline,
} from './sessionOps';
import { DISPATCH_TIMEOUT_MS, LIST_TIMEOUT_MS, RESOLVE_SESSION_BUDGET_MS } from './cliTimeouts';
import {
  activityFromSupervisor,
  buildDispatchArgs,
  buildSessionSettings,
  checkExtraArgs,
  isJobRunning,
} from './supervisorSession';
import {
  parseDispatchOutput,
  parseUntrustedAddDir,
  parseUntrustedRoot,
} from '@main/claudeContract/supervisorOutput';
import { extraArgFlagNames, validateExtraArgs } from '@shared/extraArgs';
import { APP_ENV_PLACE, unreadableEnvMessage } from '@shared/taskEnv';
import type { TaskEffort } from '@shared/effort';
import { settingsService } from '@main/services/settings';
import { databaseService } from '@main/db';
import { readLevel, tellLevelChanged } from '@main/services/levels';
import {
  isCurrentGeneration,
  settingsGeneration,
  taskSettingsPath,
  writeTaskSettings,
} from './taskSettings';
import {
  assertEnded,
  assertLists,
  assertNoCopyOwed,
  assertNoSpare,
  copyConversation,
  dropSpare,
  NothingToMoveError,
  planMove,
  runningJob,
  type PlannedMove,
} from './conversationMove';
import { giveScratchBack, reasonOf, scratchSetAside, setScratchAside } from './keptScratch';
import { tellRestartFailures, type RestartFailure } from './restartToast';
import { tellCopyLost } from './copyToast';
import {
  addPendingPrompt,
  assertGoTogether,
  givenPrompt,
  PromptWaitsError,
  leftOut,
  replacePendingPrompt,
  tellUnsure,
  waitingWith,
  withPromptsTold,
  type GivenPrompt,
  type PromptNotSent,
} from './givenPrompt';
import { syncTaskSkills } from './taskSkills';
import { DEFAULT_ORCHESTRATOR_PROMPT, isOrchestratorTask } from '@shared/orchestrator';
import { CONVERSATION_CLAUDE_VERSION, showsConversation } from '@shared/showsConversation';
import { dropTaskInbox } from './taskInbox';
import {
  ConversationUnreadableError,
  hasConversation,
  isFreshStart,
  isMidTurn,
  isUnheardSinceMove,
  owedCopy,
  setFreshStart,
  setTaskSession,
  setUnheardSinceMove,
  startHomeOf,
  startsElsewhere,
  taskConversation,
  placeConversation,
} from './taskSessions';
import {
  isPermissionMode,
  type PermissionMode,
  type StoredTask,
  type TaskModel,
} from '@shared/types';
import type { WorkspaceSessionConfig } from '@shared/workspaceConfig';
import type { RendererSleepReason } from '@shared/pty';
import { sessionPtyId } from '@shared/ptyIds';
import { caught, caughtAs, ExpectedError } from '@shared/caught';

/** What a task with Dash access needs in its session (control/taskAccess builds it). */
export interface SessionAccess {
  env: Record<string, string>;
  allow: string[];
  /** SessionStart hooks, for every source (startup, resume, clear, compact). */
  sessionStart: { type: 'command'; command: string }[];
  /** dashctl's own path, for a session whose PATH lacks it. */
  dashctl: string;
}

/** What the lifecycle asks of the packages above it (main.ts connects them). */
export interface TaskSessionPorts {
  /**
   * The task's Dash access (control/taskAccess builds it, and services never
   * import control/); null without Dash access, or while the control API is
   * not running.
   */
  sessionAccess(task: { id: string; dashAccess: boolean }): SessionAccess | null;
  /** Tells the task list a task's view changed (taskEvents). */
  taskListChanged(projectId: string): void;
  conversation: ConversationPort;
}

/** What a session shown as a conversation needs of the view that shows it. */
interface ConversationPort {
  /** Before a session of `home` starts: what `env` needs to know. Never rejects. */
  prepare(home: ClaudeHome): Promise<void>;
  /** What such a session's env gets, over the env it has. */
  env(
    home: ClaudeHome,
    taskId: string,
    sessionEnv: Readonly<Record<string, string>>,
  ): Record<string, string>;
  /** What Claude is told of the view as such a session begins; empty for nothing. */
  context: string;
  /** Runs a command of Claude Code's in the task's session, among the person's own input to it. */
  run(taskId: string, command: string): Promise<void>;
}

/** Until main.ts connects: sessions start without Dash access. */
const NO_PORTS: TaskSessionPorts = {
  sessionAccess: () => null,
  taskListChanged: () => {},
  conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
};

/**
 * `claude --bg` refused `root`: its workspace trust prompt was never accepted
 * (the task's folder, or an `--add-dir` one). A background session cannot show
 * the prompt, so the pane runs it (runTrustPrompt) and starts again.
 */
export class UntrustedWorkspaceError extends ExpectedError {
  constructor(
    message: string,
    readonly root: string,
    readonly kind: 'workspace' | 'addDir' = 'workspace',
  ) {
    super(message);
    this.name = 'UntrustedWorkspaceError';
  }
}

/** The session's env holds values this build can't decrypt (another build's or
 *  machine's keychain): a dispatch or respawn waits for the person to enter them again. */
class UnreadableEnvError extends IpcError {
  constructor(keys: readonly string[], place?: string) {
    super(unreadableEnvMessage(keys, place), 'ENV_UNREADABLE');
    this.name = 'UnreadableEnvError';
  }
}

/** Why no session of a task starts now: a value of its own vars, or of Settings', can't be read. Null where all can. */
function unreadableEnv(ofTask: readonly string[]): UnreadableEnvError | null {
  if (ofTask.length > 0) return new UnreadableEnvError(ofTask);
  const ofApp = settingsService.unreadableEnvVars();
  return ofApp.length > 0 ? new UnreadableEnvError(ofApp, APP_ENV_PLACE) : null;
}

/** For what ends a session to start it again: asked before it ends. */
function assertEnvReadable(taskId: string): void {
  const unreadable = unreadableEnv(databaseService.readTaskEnv(taskId).unreadable);
  if (unreadable) throw unreadable;
}

/** The task's settings file couldn't be written: no dispatch or respawn without it. */
export class TaskSettingsError extends IpcError {
  constructor(cause: unknown) {
    super(
      `Dash couldn't write this task's session settings (${cause instanceof Error ? cause.message : String(cause)}), so its session wasn't started.`,
      'UNAVAILABLE',
      { cause },
    );
    this.name = 'TaskSettingsError';
  }
}

/**
 * Whether the CLI takes `permissions.denyInsteadOfPrompting` (2.1.319, newer
 * than MIN_CLAUDE_VERSION). An older one isn't given the key: a settings key
 * it doesn't know may cost the whole file (env, dashctl), and it would only
 * prompt as before.
 */
function supportsDenyInsteadOfPrompting(): boolean {
  if (isClaudeVersionAtLeast(2, 1, 319)) return true;
  console.info('[taskSessions] deny instead of prompting needs Claude Code 2.1.319 or later');
  return false;
}

/**
 * What a session whose task denies instead of prompting is told at each start.
 * Facts, not commands: Claude Code may take a hook's orders for a prompt
 * injection. The last sentence covers a person who joins, and a setting turned
 * off later, as what a conversation was told stays in it.
 */
const UNATTENDED_CONTEXT =
  'This session runs unattended: nobody is expected to be watching it, so a question may get no answer. Work continues on stated assumptions. If the person writes in this session, they are there and can be asked.';

/** What a task's settings file is built from: its row, and its env once decrypted. */
interface TaskSettingsSource {
  id: string;
  projectId: string;
  cwd: string;
  /** Where its job is, or is to be. */
  home: ClaudeHome;
  dashAccess: boolean;
  taskEnv: Record<string, string>;
  contextPrompt: string | null;
  denyInsteadOfPrompting: boolean;
}

/** What a task's dispatch takes from its row and Settings, read at the moment:
 *  a start and Settings' preview of its command build from the same. */
interface TaskLaunch {
  /** → `--name`. */
  name: string;
  permissionMode: PermissionMode;
  model: TaskModel;
  /** The task's own, else Settings → Claude's default. */
  effort: TaskEffort | null;
  agent: string | null;
  /** The orchestrator's role prompt, else the project's. */
  appendSystemPrompt?: string;
  addDirs: string[];
  /** The person's own flags, as typed (buildDispatchArgs checks them). */
  extraArgs: string | null;
}

/** The session a start or restart got, or the folder that needs trust before there is one. */
export type Restarted = ({ jobId: string } | { needsTrust: string }) & {
  /** An earlier prompt that doesn't go with it. */
  promptNotSent: PromptNotSent | null;
};

type TaskSessionStart = {
  promptNotSent: PromptNotSent | null;
  jobId: string;
  cwd: string;
  env: Record<string, string>;
  claudePath: string;
};

/**
 * A conversation's own terminal, which nobody sees: as wide as a line may be
 * and as tall as a prompt may be, so neither is cut.
 */
const BRIDGE_GRID = { cols: 300, rows: 400 };

/** The installed Claude Code can't show a session as a conversation. */
export class ConversationUnsupportedError extends ExpectedError {
  constructor() {
    super(
      `Showing a session as a conversation needs Claude Code ${CONVERSATION_CLAUDE_VERSION.join('.')} or later. Update it, or choose Show as terminal in the task's menu, or for all tasks in Settings → Conversation.`,
    );
  }
}

/** What a conversation hears of its bridge. */
interface BridgeHooks {
  /** It drew something. */
  onOutput: () => void;
  /** Its client exited by itself. */
  onExit: () => void;
  /** Asked before anything is attached: false once it closed. */
  isWanted: () => boolean;
}

/** A prompt as `--append-system-prompt` takes it: trimmed, none when empty. */
function promptArg(text: string): string | undefined {
  return text.trim() || undefined;
}

/** The project's `session` config, read fresh at each start; none on a read error. */
function projectSessionConfig(task: { projectId: string }): WorkspaceSessionConfig | undefined {
  try {
    const project = databaseService.getProject(task.projectId);
    return project ? loadWorkspaceConfig(project.path)?.session : undefined;
  } catch (err) {
    caught('taskSessions.projectConfig', err, "the project's session config was not read");
    return undefined;
  }
}

/**
 * How long a session start may take: each CLI timeout along a healthy start's
 * longest path (the first start's probes, a moved job's find, stop and rm, a
 * dispatch and its session-id lookup). A stop or delete waits at most this long.
 */
export const START_DEADLINE_MS =
  2 * CLI_PROBE_TIMEOUT_MS + 3 * LIST_TIMEOUT_MS + DISPATCH_TIMEOUT_MS + RESOLVE_SESSION_BUDGET_MS;

/** A restart-and-start: the restart's find, stop and rm, then a whole start. */
const RESTART_START_DEADLINE_MS = 3 * LIST_TIMEOUT_MS + START_DEADLINE_MS;

/** `/rc` and its Enter would answer what the session asks. */
function refuseWhileAsking(taskId: string): void {
  if (!activityMonitor.isWaiting(taskId) && !isUnheardSinceMove(taskId)) return;
  throw new IpcError('Answer what Claude asks in the terminal first.', 'UNAVAILABLE');
}

/**
 * `work`, unless `signal` aborts first: for a start's awaits on what takes no
 * signal (the shared CLI probe). Throws the signal's reason, once aborted, even
 * when `work` settled first.
 */
async function untilAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
    signal.throwIfAborted();
  }
}

function unwantedError(taskId: string, signal: AbortSignal): Error {
  return signal.aborted && signal.reason instanceof Error
    ? signal.reason
    : new SupersededStartError(taskId);
}

/**
 * After every start: a task deleted or shelved meanwhile must not keep a running
 * session. Catches what doesn't wait on the op queue (a project archive stops only
 * tasks that already have a job). A deleted task's job is forgotten, a shelved
 * one's only stopped, so a restore resumes it; the start is refused.
 */
async function reapIfClosed(taskId: string, job: ClaudeJob): Promise<void> {
  const task = databaseService.getTask(taskId);
  if (task && !databaseService.isTaskShelved(task)) return;
  await supervisorService.stop(job).catch((err: unknown) => caught('taskSessions.reapStop', err));
  if (task) {
    databaseService.markTaskSessionStopped(taskId);
  } else {
    await supervisorService
      .remove(job)
      .catch((err: unknown) => caught('taskSessions.reapRemove', err));
  }
  throw new SupersededStartError(taskId);
}

/** Whether the job's session is stopped for sure; rejects when `signal` cut that short. */
async function stopJob(job: ClaudeJob, call: CliCall): Promise<boolean> {
  const isStopped = await supervisorService
    .stop(job, call)
    .then(() => true, caughtAs('taskSessions.retireStop', false));
  // A stop the deadline cut short leaves the job running, on its files.
  call.signal?.throwIfAborted();
  return isStopped;
}

const forgetJob = (job: ClaudeJob, call: CliCall): Promise<void> =>
  supervisorService
    .remove(job, call)
    .catch((err: unknown) => caught('taskSessions.retireRemove', err));

/**
 * Stop and forget the job the task goes on without, its scratch files set aside
 * for the one that follows, and a prompt that `sessionId`, the session it is in,
 * hasn't read put back for that one too, unless `dropsPrompt`. The files come
 * first: when they can't be taken out it throws, and the job stays the task's,
 * stopped, with them in its folder. `hasEnded` runs between the stop and that, and
 * throws in the same way where the job must not go before its session is seen to
 * have ended. `goesOnIn`, asked as the job comes off the row, so never where this
 * throws before that: the session the task goes on in. Returns the prompt the job was given.
 */
async function retireJob(
  taskId: string,
  job: ClaudeJob,
  sessionId: string | null,
  {
    signal,
    hasEnded,
    dropsPrompt,
    goesOnIn,
  }: CliCall & {
    hasEnded?: () => Promise<void>;
    dropsPrompt?: boolean;
    goesOnIn: () => string | null;
  },
): Promise<GivenPrompt | null> {
  const isStopped = await stopJob(job, { signal });
  await hasEnded?.();
  // After the stop, as it may read it until then, and before its state goes with the job.
  const task = databaseService.getTask(taskId);
  const given = task ? await givenPrompt(task, job, sessionId) : null;
  if (given?.fate === 'unread' && !isStopped) given.fate = 'unsure';
  // A task deleted meanwhile has no next job.
  if (task) await setScratchAside(taskId, job, signal);
  // Past the deadline the job stays the task's, and may be woken: its next start gives the files back.
  signal?.throwIfAborted();
  const leave = (pendingPrompt?: string) =>
    setTaskSession(taskId, { jobId: null, sessionId: goesOnIn(), pendingPrompt });
  const waits = given?.fate === 'unread' && !dropsPrompt;
  // In one write, and before the job goes, whose state is the prompt's only other
  // place: one that stays, as Dash ends here, is removed by the next start (takeUpJob).
  if (waits) leave(waitingWith(given.text, taskId));
  await forgetJob(job, { signal });
  signal?.throwIfAborted();
  if (!waits) leave();
  if (task) tellUnsure(task, job, given);
  return given;
}

/**
 * The conversation the task is still to start as a copy of, if any. `lost`:
 * Claude Code has deleted it since. A dispatch that asks for it then is
 * accepted, prompt and all, and its job fails (verified live, 2.1.358). Refuses
 * when that can't be told.
 */
function copyToMake(taskId: string): { of: string; lost: boolean } | null {
  const of = owedCopy(taskId);
  if (of === null) return null;
  const home = homeOf(taskId);
  const exists = conversationExists(home, of);
  if (exists === 'unknown') throw new ConversationUnreadableError(home);
  return { of, lost: exists === 'no' };
}

/**
 * A new job would begin empty, or on a resume that fails, while the task's
 * conversation is in a folder that can't be read.
 */
function refuseUnreadableConversation(taskId: string): void {
  const task = databaseService.getTask(taskId);
  if (!task) return;
  const conversation = taskConversation(task);
  if (conversation.exists === 'unknown') throw new ConversationUnreadableError(conversation.home);
}

/**
 * A start's work, for its turn in the queue. Refused there for a task archived by
 * then, before anything of its session ends: it would start out of the person's sight.
 */
function unlessShelved<T>(
  taskId: string,
  work: (signal: AbortSignal) => Promise<T>,
): (signal: AbortSignal) => Promise<T> {
  return async (signal) => {
    const task = databaseService.getTask(taskId);
    if (task && databaseService.isTaskShelved(task)) {
      throw new IpcError(
        task.archivedAt
          ? `${task.name} is archived, so nothing was started. Restore it first.`
          : `${task.name}'s project is archived, so nothing was started. Restore the project first.`,
        'CANCELLED',
      );
    }
    return work(signal);
  };
}

/** How long after a job is made its row can have no process yet: for one listing, as seen live (2.1.358). */
const NEW_JOB_MS = 30_000;

const TRUST_POLL_MS = 500;

/** Why a session was put to sleep (`session_slept.reason`, docs/telemetry.md). */
export type SleepReason = RendererSleepReason | 'task_archived' | 'project_archived' | 'quit';

const SUBMIT_ENTER_DELAY_MS = 100;

/**
 * Every task's session under the supervisor (start, attach, stop, remove,
 * restart, the trust prompt), with the PTYs that show it.
 */
export class TaskSessionService {
  private ports: TaskSessionPorts = NO_PORTS;
  /** Tasks whose `/rc` is on its way into the session: a second would open its panel. */
  private readonly typingRc = new Set<string>();
  /** The account each start under way puts its job in, by task. */
  private readonly startingIn = new Map<string, string>();
  /** Both accounts of each move under way, by task: it can go back to the first. */
  private readonly movingBetween = new Map<string, readonly string[]>();
  /** Jobs a start keeps on another settings file, warned about once each. */
  private readonly warnedJobs = new Set<string>();
  /** Trust root per task whose last dispatch was refused as untrusted. */
  private readonly untrustedRoots = new Map<string, string>();
  /** `claude stop` every task session before quitting (setting `stopSessionsOnQuit`,
   *  default off: sessions outlive Dash by design). */
  private stopOnQuit = false;
  /** Whether sessions show as conversations; null until the renderer has said. */
  private conversations: boolean | null = null;
  /** Settings' role prompt for the orchestrator; null for Dash's default. */
  private orchestratorPrompt: string | null = null;
  /**
   * Dash's resolved theme, as the renderer reports it at boot and on change (a
   * pane start's own isDark also lands here). A start with no pane (the control
   * API) uses it: Dash's theme is not the OS theme, and the env is frozen into
   * the job, so guessing wrong would stick for the session's life.
   */
  private lastIsDark = true;
  /** Every task's session lifecycle, one op at a time (start, stop, remove, restart). */
  private readonly ops = createSessionOps<TaskSessionStart>({ startDeadlineMs: START_DEADLINE_MS });
  /**
   * Set by quit. With `stopOnQuit` on, a start still in flight then must not
   * leave a job behind; off (the default), sessions outlive Dash, so a job
   * that lands in the exit window is recorded as usual.
   */
  private quitting = false;

  private readonly restartListeners: ((taskId: string) => void)[] = [];

  constructor(private readonly ptys: PtyRegistry) {
    // Activity and context usage are keyed by task and describe the session,
    // which outlives its attach client, so they go only with a shell or a service.
    ptys.onRemoved(({ id, kind }) => {
      if (kind !== 'agent' && kind !== 'bridge') {
        activityMonitor.unregister(id);
        contextUsageService.unregister(id);
      }
    });
  }

  /** Calls `listener` with a task as its session begins to be restarted: its job is about to go. */
  onRestarting(listener: (taskId: string) => void): void {
    this.restartListeners.push(listener);
  }

  /** Called once from main.ts, before any task session starts. */
  connect(ports: TaskSessionPorts): void {
    this.ports = ports;
    remoteControlService.connect({
      refreshSettings: (taskId) => this.refreshSettings(taskId),
      relist: () => supervisorService.refresh('remote-control'),
    });
  }

  /**
   * The first prompt the task's next dispatch submits, as its positional argument:
   * no keystroke injection after the spawn. On the task's row until the job
   * that runs it is recorded, so a failed start or a quit doesn't lose it.
   */
  setInitialPrompt(taskId: string, prompt: string): void {
    databaseService.setPendingPrompt(taskId, prompt);
  }

  /**
   * Drop the prompt that waits for the task's next start, and return it; null when
   * none does, or a job Dash didn't record has it. At its turn in the queue: a start
   * under way sends it, or leaves it waiting.
   */
  dropPendingPrompt(taskId: string): Promise<string | null> {
    return this.ops.run(taskId, 'settings', async () => {
      await this.takeUpJob(taskId);
      const task = databaseService.getTask(taskId);
      const waiting = databaseService.getPendingPrompt(taskId);
      if (!task || waiting === null) return null;
      databaseService.setPendingPrompt(taskId, null);
      this.ports.taskListChanged(task.projectId);
      telemetryService.capture('pending_prompt_dropped');
      return waiting;
    });
  }

  /** The trust root the task's last dispatch was refused for, if it still waits
   *  on Claude Code's trust prompt. */
  untrustedRoot(taskId: string): string | undefined {
    return this.untrustedRoots.get(taskId);
  }

  /**
   * Whether the task is clear of the needs-trust mark; a root trusted since
   * (`claude` run there outside Dash) drops the mark.
   */
  async recheckTrust(taskId: string): Promise<boolean> {
    const root = this.untrustedRoots.get(taskId);
    if (!root) return true;
    if (!(await isWorkspaceTrusted(startHomeOf(taskId), root))) return false;
    if (this.untrustedRoots.get(taskId) === root) this.untrustedRoots.delete(taskId);
    return true;
  }

  /** The `showConversation` setting, for each task without a choice of its own. A running session changes over at its next idle moment. */
  setConversations(shown: boolean): void {
    this.conversations = shown;
  }

  /**
   * Ready the accounts whose sessions are to run as conversations, for a settings
   * file written before its session starts (a sleeping one's): a start does it itself.
   */
  async prepareConversations(): Promise<void> {
    let tasks: StoredTask[] = [];
    try {
      tasks = databaseService
        .getTasksWithSessions()
        .filter((task) => !task.shelved && this.isConversation(task.id));
    } catch (err) {
      caught('taskSessions.tasks', err, 'the tasks were not read');
    }
    const homes = new Map(tasks.map((task) => [homeOf(task).id, homeOf(task)]));
    await Promise.all([...homes.values()].map((home) => this.ports.conversation.prepare(home)));
  }

  /**
   * Whether the task's session is to run as a conversation. Before the setting
   * is known, it is what its job runs as, so a restart then doesn't change it.
   * Never the orchestrator's, which the terminal shows.
   */
  private isConversation(taskId: string): boolean {
    const byDefault = this.conversations ?? databaseService.getTaskSettingsGeneration(taskId) < 0;
    const own = databaseService.getTask(taskId)?.showConversation ?? null;
    return showsConversation({ id: taskId, showConversation: own }, byDefault);
  }

  /** Whether the task's job started on what its settings file is to hold now. */
  isOnCurrentSettings(taskId: string): boolean {
    return isCurrentGeneration(
      databaseService.getTaskSettingsGeneration(taskId),
      this.isConversation(taskId),
    );
  }

  /** Record that the task's job starts on its settings file as it is now. */
  noteCurrentSettings(taskId: string): void {
    databaseService.setTaskSettingsGeneration(
      taskId,
      settingsGeneration(this.isConversation(taskId)),
    );
  }

  /** The `stopSessionsOnQuit` setting. */
  setStopOnQuit(enabled: boolean): void {
    this.stopOnQuit = enabled;
  }

  /** Settings' role prompt for the orchestrator: its session takes it at its next start. */
  setOrchestratorPrompt(text: string | null): void {
    this.orchestratorPrompt = text;
  }

  /** The task's `--append-system-prompt`: the orchestrator's role, which the
   *  person may clear, else its project's. */
  private appendSystemPromptFor(task: { id: string; projectId: string }): string | undefined {
    if (!isOrchestratorTask(task)) return projectSessionConfig(task)?.appendSystemPrompt;
    return promptArg(this.orchestratorPrompt ?? DEFAULT_ORCHESTRATOR_PROMPT);
  }

  private launchOf(task: StoredTask): TaskLaunch {
    return {
      name: task.name,
      permissionMode: task.permissionMode,
      model: task.model,
      effort: task.effort ?? getDefaultEffort(),
      agent: task.agent,
      appendSystemPrompt: this.appendSystemPromptFor(task),
      addDirs: task.addDirs,
      extraArgs: task.extraArgs,
    };
  }

  /**
   * The command the task's next start runs, as argv, for Settings to show:
   * the start's own builder, with `draft` in place of what is saved. It names
   * the session the start would resume as the task's last recorded one.
   */
  async invocation(
    taskId: string,
    draft: { extraArgs?: string | null; appendSystemPrompt?: string } = {},
  ): Promise<string[]> {
    const task = databaseService.getTask(taskId);
    if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
    const claudePath = (await findClaudePath()) ?? 'claude';
    return [
      claudePath,
      ...buildDispatchArgs({
        ...this.launchOf(task),
        ...(draft.extraArgs !== undefined && { extraArgs: draft.extraArgs }),
        ...(draft.appendSystemPrompt !== undefined && {
          appendSystemPrompt: promptArg(draft.appendSystemPrompt),
        }),
        settingsPath: taskSettingsPath(task.id),
        resumeSessionId: task.sessionId,
      }),
    ];
  }

  /** The commit attribution setting, rewritten into every live task's settings file. */
  setCommitAttribution(value: string | undefined): void {
    setCommitAttributionValue(value);
    this.refreshLiveSettings();
  }

  /** Rewrite every live task's settings file, by the app's settings as they are now. */
  refreshLiveSettings(): void {
    let tasks: { id: string }[] = [];
    try {
      tasks = databaseService.getTasksWithSessions().filter((task) => !task.shelved);
    } catch (err) {
      caught('taskSessions.tasks', err, 'the tasks were not read');
    }
    for (const task of tasks) this.refreshSettings(task.id);
  }

  /**
   * Write the task's settings file and return its path and generation: everything its session
   * needs from Dash (env, dashctl access, the hooks and statusLine that report
   * it, its CPU budget and command priority, that nobody watches it, its context
   * on a reset, commit attribution, Remote Control, its project's compact window). Throws when it can't.
   */
  private writeSettingsFor(task: TaskSettingsSource): { path: string; generation: number } {
    const asConversation = this.isConversation(task.id);
    const dash = this.ports.sessionAccess({ id: task.id, dashAccess: task.dashAccess });
    const sessionEnv = buildSessionEnv(task.cwd, task.taskEnv);
    const file = writeTaskSettings(
      task.id,
      buildSessionSettings({
        allowTools: dash?.allow,
        // Dash's own last: a task's env never replaces its dashctl access or its tag.
        env: {
          ...sessionEnv,
          ...(asConversation ? this.ports.conversation.env(task.home, task.id, sessionEnv) : {}),
          ...dash?.env,
          [TASK_TAG]: taskTag(app.getPath('userData'), task.id),
        },
        taskHooks: buildTaskHooks(task.id),
        attribution: sessionAttribution(),
        preGrantProjectMcp: preGrantsProjectMcp(task.home, task.cwd),
        remoteControl: remoteControlService.isWanted(task.id),
        autoCompactWindow: projectSessionConfig(task)?.autoCompactWindow,
        sessionStart: [
          // First: a low command starts its shell again there, and what comes before runs twice.
          ...commandPriorityService.sessionStart(),
          ...(dash?.sessionStart ?? []),
          ...cpuBudgetService.sessionStart(),
          // Here, not in the system prompt: a resume keeps the one its conversation began with.
          ...(task.denyInsteadOfPrompting ? [taskContextHook(UNATTENDED_CONTEXT)] : []),
          ...(asConversation && this.ports.conversation.context
            ? [taskContextHook(this.ports.conversation.context)]
            : []),
        ],
        // Not on startup, where the first prompt holds it, or resume, which keeps it.
        onReset: task.contextPrompt ? [taskContextHook(task.contextPrompt)] : undefined,
        denyInsteadOfPrompting: task.denyInsteadOfPrompting && supportsDenyInsteadOfPrompting(),
        asConversation,
      }),
    );
    return { path: file, generation: settingsGeneration(asConversation) };
  }

  /**
   * Rewrite the settings file of a task that has a job, after a change to what
   * it holds (a linked item's context, commit attribution). Claude Code reads it
   * at the job's next respawn, not while the session runs. Skipped while an env
   * value can't be decrypted: the file the job has still holds it. Returns
   * whether it was written.
   */
  refreshSettings(taskId: string): boolean {
    try {
      const task = databaseService.getTask(taskId);
      if (!task?.jobId) return false;
      const taskEnv = databaseService.readTaskEnv(taskId);
      if (unreadableEnv(taskEnv.unreadable)) return false;
      this.writeSettingsFor({
        ...task,
        cwd: task.path,
        home: homeOf(task),
        taskEnv: taskEnv.env,
      });
      return true;
    } catch (err) {
      caught('taskSessions.refreshSettings', err, `task ${taskId}'s settings file was not written`);
      return false;
    }
  }

  /**
   * What a listed job starts with when it should be replaced to start on
   * `ours`, this Dash's settings file for the task: it starts on none, or on
   * another task's in this Dash's folder. Null to keep it: it starts on
   * `ours`, its state can't say, it is another Dash's (replacing it there
   * would fork its conversation between two jobs), or its permission mode is
   * one Dash has no name for, which a replacement could only widen.
   */
  private async replaceableLaunch(
    job: ClaudeJob,
    ours: string,
  ): Promise<{ permissionMode: PermissionMode | null } | null> {
    const launch = await supervisorService.launchOf(job);
    if (!launch) return null;
    const { settingsFile, permissionMode } = launch;
    if (settingsFile !== null && samePath(settingsFile, ours)) return null;
    const keep = (why: string) => {
      const key = keyOf(job);
      if (this.warnedJobs.has(key)) return null;
      this.warnedJobs.add(key);
      console.info(`[taskSessions] job ${job.id} keeps running without Dash's hooks: ${why}`);
      return null;
    };
    if (settingsFile !== null && !samePath(path.dirname(settingsFile), path.dirname(ours))) {
      return keep(`it starts on ${settingsFile}, another Dash's; a restart here replaces it`);
    }
    if (permissionMode !== null && !isPermissionMode(permissionMode)) {
      return keep(`its permission mode ${permissionMode} has no name in Dash`);
    }
    return { permissionMode };
  }

  /**
   * Make sure the task has a live job under the supervisor and return its id:
   * dispatch (`claude --bg`) when it has none, the supervisor no longer lists it,
   * or it is still in the folder Dash moved the task out of. A dispatch resumes
   * the recorded session, else the last of the task's own.
   * `wakeStopped`: wake a listed job whose process is gone with `claude respawn`,
   * which keeps its dispatch options (a pane start needs none: attach wakes it).
   * `reload`: respawn a running one too, if it is idle.
   */
  private async ensureTaskSession(
    opts: TaskLaunch & {
      id: string;
      projectId: string;
      cwd: string;
      previousPath?: string | null;
      /** Where its job is, and a dispatch puts one. */
      home: ClaudeHome;
      jobId: string | null;
      sessionId: string | null;
      /** From the task row at this call, so a restart after toggling picks it up. */
      dashAccess: boolean;
      /** The task's own env vars, for its settings file. */
      taskEnv: Record<string, string>;
      /** Its vars Dash can't decrypt: no dispatch or respawn until they are entered again. */
      unreadableEnv: string[];
      /** The task's context, re-injected on clear and compact (taskContextHook). */
      contextPrompt: string | null;
      denyInsteadOfPrompting: boolean;
      /** The dispatch process's env (buildClaudeEnv). */
      env: Record<string, string>;
      wakeStopped?: boolean;
      /** Restart a running job in place when it is between turns, so it reads its settings file again. */
      reload?: boolean;
      /** The start's deadline (this.ops): aborts the CLI call in flight. */
      signal: AbortSignal;
      /** Told of a prompt the session goes on without, though it may be unread. */
      onPromptNotSent: (prompt: PromptNotSent) => void;
    },
  ): Promise<string> {
    opts.signal.throwIfAborted();
    const dash = this.ports.sessionAccess({ id: opts.id, dashAccess: opts.dashAccess });
    // Before any respawn or dispatch: the job reads it on each. Not without
    // every env value: a live job keeps the file it has, which holds them.
    let settings: { path: string; generation: number } | { error: unknown } | null = null;
    if (this.isConversation(opts.id)) await this.ports.conversation.prepare(opts.home);
    const unreadable = unreadableEnv(opts.unreadableEnv);
    if (!unreadable) {
      try {
        settings = this.writeSettingsFor(opts);
      } catch (error) {
        caught(
          'taskSessions.writeSettings',
          error,
          `task ${opts.id}'s settings file was not written`,
        );
        settings = { error };
      }
    }
    // As the file was written: the person may have changed how sessions show since.
    const startedOnSettings = () => {
      if (settings && 'path' in settings) {
        databaseService.setTaskSettingsGeneration(opts.id, settings.generation);
      }
    };
    // A session started without its file would run unseen by Dash: no hooks, no
    // env, no dashctl. A live job is left alone: it runs on the file it read.
    const refuseUnwrittenSettings = () => {
      if (unreadable) throw unreadable;
      if (settings && 'error' in settings) throw new TaskSettingsError(settings.error);
    };
    // The skills Dash writes into the checkout: dashctl's while access is on
    // (never without the control API), and how to send the Dash team feedback.
    try {
      await syncTaskSkills(opts.cwd, {
        dashAccess: dash !== null,
        scope: isOrchestratorTask(opts.id) ? 'orchestrator' : 'task',
        dashctl: dash?.dashctl ?? null,
        dashVersion: app.getVersion(),
      });
    } catch (err) {
      caught('taskSessions.skills', err, `task ${opts.id}'s skills were not written`);
    }
    opts.signal.throwIfAborted();
    let resumeSessionId = opts.sessionId;
    let otherLaunch: { permissionMode: PermissionMode | null } | null = null;
    if (opts.jobId) {
      const job = { home: opts.home, id: opts.jobId };
      let row;
      try {
        row = await supervisorService.find(job, { signal: opts.signal });
      } catch (err) {
        opts.signal.throwIfAborted();
        caught('taskSessions.find', err, `not listed; job ${opts.jobId} is taken for live`);
        return opts.jobId;
      }
      // Only a job still in the folder Dash moved the task out of is replaced.
      // Its cwd alone doesn't say that: it follows the session into a worktree
      // it enters (verified live, 2.1.337), and that job is still the task's.
      const leftBehind = !!row && !!opts.previousPath && samePath(row.cwd, opts.previousPath);
      const isNew = row?.state === 'working' && Date.now() - row.startedAt < NEW_JOB_MS;
      const asleep = !!row && (row.state === 'stopped' || (row.pid === undefined && !isNew));
      const idle = !!row && activityFromSupervisor(row).state === 'idle';
      // A job another Dash dispatched (its own userData's file), or one from
      // before Dash passed this file, runs without the hooks and status line
      // Dash writes here, and a respawn keeps its flags: only a new dispatch
      // brings it onto this file. Between turns only: that drops the turn in flight.
      otherLaunch =
        !!row && !leftBehind && !!settings && 'path' in settings
          ? await this.replaceableLaunch(job, settings.path)
          : null;
      if (otherLaunch && !asleep && !idle) {
        // Older than any generation: SessionRollover reloads it at its next idle moment.
        databaseService.setTaskSettingsGeneration(opts.id, 0);
        return opts.jobId;
      }
      // A copy nobody wrote to wakes by copying again.
      const isLost = asleep && copyToMake(opts.id)?.lost;
      const losesPrompt =
        !!row &&
        (asleep || (opts.reload && idle)) &&
        (await this.losesPrompt(opts, job, row.sessionId ?? opts.sessionId));
      const cannotWake = isLost || losesPrompt;
      if (row && !leftBehind && !otherLaunch && !cannotWake) {
        // A reload only between turns: a respawn drops the turn in flight
        // (verified live, 2.1.337).
        const respawn = asleep ? opts.wakeStopped : opts.reload && idle;
        if (respawn) {
          refuseUnwrittenSettings();
          remoteControlService.starting(opts.id);
          await supervisorService.respawn(job, { signal: opts.signal });
          if (asleep && this.unwanted(opts.signal)) {
            // Nothing will attach to it: back to sleep, as it was.
            await supervisorService
              .stop(job)
              .catch((err: unknown) => caught('taskSessions.unwantedStop', err));
            throw unwantedError(opts.id, opts.signal);
          }
          telemetryService.capture(asleep ? 'session_woken' : 'session_reloaded');
          devMemoryLog.event(asleep ? 'session.woke' : 'session.reloaded', { taskId: opts.id });
        }
        // A stopped job reads the file as it wakes, whoever wakes it. One only
        // missing its process may be starting on the file as it was.
        if (respawn || row.state === 'stopped') startedOnSettings();
        return opts.jobId;
      }
      refuseUnwrittenSettings();
      refuseUnreadableConversation(opts.id);
      if (row) {
        // Before the job goes: what would refuse its replacement's dispatch.
        checkExtraArgs(opts.extraArgs);
        // The supervisor would refuse a resume there ("working directory no
        // longer exists") and queue the prompt. Drop it.
        resumeSessionId = row.sessionId ?? resumeSessionId;
        // Recorded first, so a dispatch that fails resumes its newest session;
        // the job only once it is gone, so a start cut short here finds it again.
        setTaskSession(opts.id, { jobId: opts.jobId, sessionId: resumeSessionId });
        const goesOn = resumeSessionId;
        const given = await retireJob(opts.id, job, goesOn, {
          signal: opts.signal,
          goesOnIn: () => goesOn,
        });
        if (given?.fate === 'unsure') opts.onPromptNotSent(leftOut('unsure', given.text));
      }
    }
    refuseUnwrittenSettings();
    refuseUnreadableConversation(opts.id);
    // A task still owed a copy has no conversation of its own to resume: it
    // starts with the copy, or fresh when there is nothing left to copy.
    const copy = copyToMake(opts.id);
    const copied = copy && !copy.lost ? copy.of : null;
    // After a restart that found no transcript to resume, start fresh. If not,
    // the task goes on in the last of its own sessions. Only a task with none
    // recorded takes the folder's newest transcript, and never in a folder
    // other tasks share: that one may be theirs.
    const task = { id: opts.id, path: opts.cwd, previousPath: opts.previousPath ?? null };
    if (copy) resumeSessionId = copied;
    else if (!resumeSessionId && !isFreshStart(opts.id)) {
      const own = databaseService.getTaskSessions(opts.id);
      if (own.length > 0) {
        const latest = latestConversation(own);
        // Claude Code finds a conversation only in its own account.
        const isHere = latest.exists === 'yes' && latest.home.id === opts.home.id;
        resumeSessionId = isHere ? latest.sessionId : null;
      } else if (!databaseService.sharesTranscriptDir(task)) {
        resumeSessionId = findLatestSessionId(opts.home, opts.cwd, opts.previousPath);
      }
    }
    // A job replaced for its settings file keeps its own mode: the task's may
    // be wider than what the person started it with.
    const keptMode = otherLaunch?.permissionMode ?? null;
    const permissionMode = keptMode ?? opts.permissionMode;
    const prompt = databaseService.getPendingPrompt(opts.id) ?? undefined;
    const { effort } = opts;
    // As soon as the job has an id: it runs the prompt from then on, and a quit
    // during the session-id lookup would leave it to be sent again. All in one
    // go, as a listing or a hook may ask about the job before the lookup ends.
    const recordJob = (jobId: string) => {
      const extra = validateExtraArgs(opts.extraArgs);
      devMemoryLog.event('session.started', { taskId: opts.id, resumed: Boolean(resumeSessionId) });
      telemetryService.capture('session_started', {
        resumed: Boolean(resumeSessionId) && !copied,
        model: opts.model ?? 'default',
        permission_mode: permissionMode ?? 'default',
        effort: effort ?? 'default',
        // Flag names only, never their values (paths, prompts).
        extra_flags: extraArgFlagNames(extra.args),
      });
      // The supervisor accepted the folder, so it is trusted now (trusted outside
      // Dash, or after the trust prompt).
      this.untrustedRoots.delete(opts.id);
      setFreshStart(opts.id, false);
      setTaskSession(opts.id, {
        jobId,
        // Never the copied one: it is another task's, whose tokens and turns it holds.
        sessionId: copied ? null : resumeSessionId,
        home: opts.home.id,
        promptSent: prompt !== undefined,
      });
      if (copy?.lost) {
        databaseService.setForkedFrom(opts.id, null);
        tellCopyLost(opts);
      }
      if (keptMode && keptMode !== opts.permissionMode) {
        // So the task shows the mode it runs in, and its next restart keeps it.
        databaseService.updateTask(opts.id, { permissionMode: keptMode });
        this.ports.taskListChanged(opts.projectId);
      }
      startedOnSettings();
      // The first prompt starts a turn, but no hook has spoken yet: without this
      // the entry reads idle until the first one lands (tasks.wait would return at
      // once). A lost hook is corrected by the supervisor reconcile and the
      // safety valve, as for any busy state.
      if (prompt !== undefined) {
        activityMonitor.setBusy(opts.id);
        this.ports.taskListChanged(opts.projectId);
      }
    };
    let recorded = false as boolean;
    remoteControlService.starting(opts.id);
    let dispatched;
    try {
      dispatched = await supervisorService.dispatch(
        {
          home: opts.home,
          cwd: opts.cwd,
          name: opts.name,
          permissionMode,
          model: opts.model,
          prompt,
          resumeSessionId,
          forkSession: copied !== null,
          settingsPath: settings && 'path' in settings ? settings.path : undefined,
          extraArgs: opts.extraArgs,
          addDirs: opts.addDirs,
          effort,
          appendSystemPrompt: opts.appendSystemPrompt,
          agent: opts.agent,
          env: opts.env,
        },
        {
          signal: opts.signal,
          created: (jobId) => {
            if (this.unwanted(opts.signal)) return;
            recordJob(jobId);
            recorded = true;
            // At once: a first prompt may send the session straight to its files.
            void giveScratchBack(opts.id, { home: opts.home, id: jobId });
          },
        },
      );
    } catch (err) {
      if (!(err instanceof DispatchError)) throw err;
      const root = parseUntrustedRoot(err.output);
      const addDir = root ? null : parseUntrustedAddDir(err.output);
      if (!root && !addDir) throw err;
      if (addDir) {
        console.info(
          `[taskSessions] task ${opts.id}: Claude Code refused the added folder ${addDir} as untrusted`,
        );
        this.untrustedRoots.set(opts.id, addDir);
        throw new UntrustedWorkspaceError(
          `Claude Code doesn't trust ${addDir}, a folder this task adds. Accept its trust prompt for the folder, or remove it in Task settings → Advanced → Folders.`,
          addDir,
          'addDir',
        );
      }
      this.untrustedRoots.set(opts.id, root!);
      throw new UntrustedWorkspaceError(err.message, root!);
    }
    const { jobId, sessionId } = dispatched;
    if (!recorded) {
      // Landed after the start's deadline or the quit.
      await this.settleLateJob(opts.id, { home: opts.home, id: jobId }, prompt);
      throw unwantedError(opts.id, opts.signal);
    }
    // The quit stopped the job with the others: an attach would wake it.
    if (this.stoppingAll()) throw unwantedError(opts.id, opts.signal);
    // One not found in time is the reconcile's to fill in.
    if (sessionId && !opts.signal.aborted) setTaskSession(opts.id, { jobId, sessionId });
    return jobId;
  }

  /**
   * Whether the job, once woken or respawned, would go on without a prompt its
   * session hasn't read. Where Dash can't tell, it is woken, and the person told once.
   */
  private async losesPrompt(
    { id, onPromptNotSent }: { id: string; onPromptNotSent: (prompt: PromptNotSent) => void },
    job: ClaudeJob,
    sessionId: string | null,
  ): Promise<boolean> {
    const task = databaseService.getTask(id);
    const given = task ? await givenPrompt(task, job, sessionId) : null;
    if (!task || !given || given.comesBack) return false;
    const notSent = tellUnsure(task, job, given);
    if (notSent) onPromptNotSent(notSent);
    return given.fate === 'unread';
  }

  /**
   * Make the job that has the task's waiting prompt already the task's: one Dash
   * made and didn't record, as it ended first or gave up on the dispatch. The
   * settings file it starts on is this task's alone, and it was made after the prompt
   * began to wait: an older one with the same text had it another time.
   * Asked before anything else is done with either.
   */
  private async takeUpJob(taskId: string, call: CliCall = {}): Promise<void> {
    const task = databaseService.getTask(taskId);
    const prompt = databaseService.getPendingPrompt(taskId);
    const since = databaseService.getPendingPromptSince(taskId);
    if (!task || task.jobId || since === null || databaseService.isTaskShelved(task)) return;
    const home = task.sessionHome === null ? startHomeOf(task) : homeOf(task);
    const jobs = await supervisorService.jobsGiven(home, taskSettingsPath(taskId));
    const madeSince = ({ prompt: { at } }: GivenJob) => (at ?? 0) > since;
    const job = jobs
      .filter((given) => given.prompt.text === prompt && madeSince(given))
      .sort((a, b) => b.prompt.at! - a.prompt.at!)[0];
    if (!job) {
      // One a `claude rm` left: for as long as it is listed, a dispatch goes on in
      // a copy of its conversation (seen live, 2.1.358).
      const left = jobs.find((j) => j.prompt.sessionId === task.sessionId && !madeSince(j));
      if (left) await this.undoDispatch(taskId, { home, id: left.id }, call);
      return;
    }
    setFreshStart(taskId, false);
    setTaskSession(taskId, {
      jobId: job.id,
      sessionId: job.prompt.sessionId,
      home: home.id,
      promptSent: true,
    });
    this.ports.taskListChanged(task.projectId);
  }

  /**
   * A job that landed when its start was over. With a prompt it may have read, the
   * task takes it up: at once, or as Dash quits, where it is only stopped, at its next
   * start. Else, and where a later start is at work already, it is undone.
   */
  private async settleLateJob(taskId: string, job: ClaudeJob, prompt?: string): Promise<void> {
    if (prompt === undefined) return this.undoDispatch(taskId, job);
    if (this.stoppingAll()) {
      await stopJob(job, {});
      return;
    }
    if (this.ops.isIdle(taskId)) {
      await this.ops.run(taskId, 'files', () => this.takeUpJob(taskId));
    }
    if (databaseService.getTask(taskId)?.jobId !== job.id) await this.undoDispatch(taskId, job);
  }

  /** Remove a job that isn't the task's; its files go to the one the task has by now. */
  private async undoDispatch(taskId: string, job: ClaudeJob, call: CliCall = {}): Promise<void> {
    try {
      await stopJob(job, call);
      if (databaseService.getTask(taskId)) await setScratchAside(taskId, job, call.signal);
      await forgetJob(job, call);
    } catch (err) {
      caught('taskSessions.undoDispatch', err, `job ${job.id} stays listed for its scratch files`);
      return;
    }
    // In the task's queue: between a restart's set-aside and its `claude rm`,
    // the files would go into a folder about to be deleted. A task with no job
    // yet gets them at its next start.
    this.ops
      .run(taskId, 'files', async () => {
        const now = jobOf(databaseService.getTask(taskId));
        if (now) void giveScratchBack(taskId, now);
      })
      .catch((err) =>
        caught('taskSessions.giveScratchBack', err, `task ${taskId}'s scratch files wait`),
      );
  }

  /**
   * Spawn a `claude attach <jobId>` client in a PTY. The session process
   * belongs to the supervisor; this client only renders it, so killing the PTY
   * (task switch, renderer reload, quit) never touches the session.
   */
  private spawnAttach(options: {
    id: string;
    jobId: string;
    cwd: string;
    cols: number;
    rows: number;
    env: Record<string, string>;
    claudePath: string;
    taskId: string | null;
    sender?: WebContents;
    /** For a conversation, not a pane. */
    bridge?: BridgeHooks;
  }): void {
    const { id, taskId, bridge } = options;
    const args = ['attach', options.jobId];
    // On Windows, .cmd files must be invoked through cmd.exe
    const isWin = process.platform === 'win32';
    // A client spawned for this id while the caller awaited the session (two
    // pane starts at once) is replaced, not orphaned.
    const client = this.ptys.spawn({
      id,
      kind: bridge ? 'bridge' : 'agent',
      file: isWin ? 'cmd.exe' : options.claudePath,
      args: isWin ? ['/c', options.claudePath, ...args] : args,
      cwd: options.cwd,
      cols: options.cols,
      rows: options.rows,
      env: options.env,
      owner: options.sender ?? null,
      taskId,
      jobId: options.jobId,
      hooks: {
        // The Claude logo in the banner becomes Dash's "7" art.
        filter: createBannerFilter,
        // The activity clock hears every chunk as it lands; only the IPC send is batched.
        onData: () => {
          if (taskId) activityMonitor.noteData(taskId);
          bridge?.onOutput();
        },
        onExit: bridge?.onExit,
        // A bare Escape (one byte — arrow keys and the like arrive as CSI
        // sequences, `\x1b[…`) or Ctrl+C is Claude Code's interrupt. Its
        // Interrupt hook needs 2.1.335, and no hook says that Ctrl+C at the
        // prompt stopped the background agents (live, 2.1.332), so the keystroke
        // is watched too. See ActivityMonitor.setInterrupted().
        onInput: taskId
          ? (data) => {
              if (data === '\x1b' || data === '\x03') {
                activityMonitor.setInterrupted(taskId, data === '\x03' ? 'ctrl-c' : 'escape');
              }
            }
          : undefined,
      },
    });
    devMemoryLog.event('attach.spawned', { id });
    void client.exited.then(({ exitCode }) =>
      devMemoryLog.event('attach.exited', { id, exitCode }),
    );
  }

  /** Dash's resolved theme, for a start with no pane. */
  setAppIsDark(isDark: boolean): void {
    this.lastIsDark = isDark;
  }

  /** Whether a start's CLI result arrived too late to keep (its deadline, a stopping quit). */
  private unwanted(signal: AbortSignal): boolean {
    return signal.aborted || this.stoppingAll();
  }

  /** Whether Dash is quitting and takes every task session with it. */
  private stoppingAll(): boolean {
    return this.quitting && this.stopOnQuit;
  }

  /**
   * Make sure the task's session runs under the supervisor, reading everything
   * from the task row; no PTY. Shared by the pane (attach) and headless
   * starts. Throws UntrustedWorkspaceError when the folder needs the trust
   * prompt, and an UNSUPPORTED_CLI IpcError on a missing or too-old CLI.
   */
  private ensureTaskSessionFor(
    taskId: string,
    opts: { isDark?: boolean; wakeStopped?: boolean },
  ): Promise<TaskSessionStart> {
    return this.ops.start(
      taskId,
      unlessShelved(taskId, (signal) => this.startNow(taskId, opts, signal)),
    );
  }

  /** Whether the task's job runs, by a listing made now; one that can't be listed may. */
  private async mayRun(task: StoredTask, signal: AbortSignal): Promise<boolean> {
    const job = jobOf(task);
    if (!job) return false;
    try {
      return isJobRunning(await supervisorService.find(job, { signal }));
    } catch (err) {
      signal.throwIfAborted();
      caught('taskSessions.mayRun', err, `not listed; job ${job.id} is taken for live`);
      return true;
    }
  }

  /** `startSession`, and where it fails the task list hears of the prompt left waiting. */
  private async startNow(
    ...start: Parameters<TaskSessionService['startSession']>
  ): Promise<TaskSessionStart> {
    try {
      return await this.startSession(...start);
    } catch (err) {
      const task = databaseService.getTask(start[0]);
      if (task && databaseService.getPendingPrompt(task.id) !== null) {
        this.ports.taskListChanged(task.projectId);
      }
      throw err;
    }
  }

  private async startSession(
    taskId: string,
    opts: { isDark?: boolean; wakeStopped?: boolean; reload?: boolean },
    signal: AbortSignal,
  ): Promise<TaskSessionStart> {
    // Hard floor: never start a task session on a missing or too-old CLI.
    // After every await: a start past its deadline touches nothing more.
    await untilAborted(signal, requireSupportedClaude());
    // Left by a restart that ran out of time.
    await untilAborted(signal, scratchSetAside(taskId));
    // Left by a move of its conversation that was cut short; one under way may still go back to it.
    if (!this.movingBetween.has(taskId)) await untilAborted(signal, dropSpare(taskId));
    await untilAborted(signal, this.takeUpJob(taskId, { signal }));
    const before = databaseService.getTask(taskId);
    if (before && startsElsewhere(before) && !(await this.mayRun(before, signal))) {
      await this.restartNow(taskId, { reattach: true, fresh: true, unwritten: true, signal });
    }
    signal.throwIfAborted();
    const task = databaseService.getTask(taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    // Never a session quietly missing a secret it was given.
    const taskEnv = databaseService.readTaskEnv(taskId);
    // The read notes which values don't decrypt: the task list shows a change.
    const wasUnreadable = Object.keys(task.env).filter((k) => task.env[k] === 'unreadable');
    if (wasUnreadable.join('\0') !== taskEnv.unreadable.join('\0')) {
      this.ports.taskListChanged(task.projectId);
    }

    const claudePath = await untilAborted(signal, findClaudePath());
    if (!claudePath) {
      throw new IpcError(
        'Claude CLI not found. Install with: npm install -g @anthropic-ai/claude-code',
        'UNSUPPORTED_CLI',
      );
    }

    if (opts.isDark !== undefined) this.lastIsDark = opts.isDark;
    // A session that is still there is gone back to, whatever the levels say now.
    const home = task.sessionHome === null ? startHomeOf(task) : homeOf(task);
    const env = buildClaudeEnv(home, opts.isDark ?? this.lastIsDark, task.path);

    removeLegacyFolderHooks(task.path);
    const hadActivity = activityMonitor.has(taskId);
    activityMonitor.ensure(taskId);

    this.startingIn.set(taskId, home.id);
    let promptNotSent: PromptNotSent | null = null;
    try {
      // Before the settings file is written: it says how the job starts.
      const existing = jobOf(task);
      if (existing) {
        await untilAborted(signal, supervisorService.noteRemoteControl(taskId, existing));
      }
      const jobId = await this.ensureTaskSession({
        ...this.launchOf(task),
        id: taskId,
        projectId: task.projectId,
        cwd: task.path,
        previousPath: task.previousPath,
        home,
        jobId: task.jobId,
        sessionId: task.sessionId,
        dashAccess: task.dashAccess,
        taskEnv: taskEnv.env,
        unreadableEnv: taskEnv.unreadable,
        contextPrompt: task.contextPrompt,
        denyInsteadOfPrompting: task.denyInsteadOfPrompting,
        env,
        wakeStopped: opts.wakeStopped,
        reload: opts.reload,
        signal,
        onPromptNotSent: (prompt) => (promptNotSent = prompt),
      });
      // The list says which account a task is on, once there is more than one.
      if (home.id !== task.sessionHome && !accountsService.isOnlyDefault()) {
        this.ports.taskListChanged(task.projectId);
      }
      await reapIfClosed(taskId, { home, id: jobId });
      // For a job already there: an earlier start or restart was cut short with the files aside.
      void giveScratchBack(taskId, { home, id: jobId });
      // The env the session signs in with: the dispatch's, and its settings file's.
      claudeBillingService.refresh(taskId, task.path, {
        ...env,
        ...buildSessionEnv(task.path, taskEnv.env),
      });
      return { jobId, cwd: task.path, env, claudePath, promptNotSent };
    } catch (err) {
      // No session started: drop the entry made above, or the task shows an
      // idle dot for a session that does not exist (nothing would correct it —
      // the supervisor poll only covers tasks with a job). A restart had one
      // before, but its old job is gone by now.
      const hasJob = !!databaseService.getTask(taskId)?.jobId;
      if (!hadActivity || !hasJob) activityMonitor.unregister(taskId);
      if (!hasJob) remoteControlService.startFailed(taskId);
      throw err;
    } finally {
      this.startingIn.delete(taskId);
    }
  }

  /** The tasks whose start under way puts a job in the account `homeId`: none has it on record yet. */
  startsIn(homeId: string): string[] {
    const moving = [...this.movingBetween].filter(([, ids]) => ids.includes(homeId));
    const starting = [...this.startingIn].filter(([, id]) => id === homeId);
    return [...new Set([...moving, ...starting].map(([taskId]) => taskId))];
  }

  /**
   * Start the task's session without attaching to it (the control API, a task
   * nobody has open), waking a stopped job. An untrusted folder is not an error here: the result names
   * the trust root, the first prompt is kept, and opening the task in Dash runs
   * the trust prompt. A failure says so of a prompt that is kept. `isDark` defaults
   * to the last pane start's.
   */
  async start(taskId: string, opts: { isDark?: boolean } = {}): Promise<Restarted> {
    try {
      const { jobId, promptNotSent } = await this.ensureTaskSessionFor(taskId, {
        ...opts,
        wakeStopped: true,
      });
      return { jobId, promptNotSent };
    } catch (err) {
      if (err instanceof UntrustedWorkspaceError) {
        return { needsTrust: err.root, promptNotSent: null };
      }
      throw withPromptsTold(taskId, err, null);
    }
  }

  /**
   * Open the task's session in a PTY: start it, then `claude attach`. A second
   * call for the id replaces the attach client, which repaints (no mirror). Throws
   * UntrustedWorkspaceError (the pane runs the trust prompt), or
   * SupersededStartError when the id is killed meanwhile (the session runs on).
   */
  async attach(options: {
    id: string;
    cols: number;
    rows: number;
    isDark?: boolean;
    sender?: WebContents;
  }): Promise<{
    reattached: boolean;
    isDirectSpawn: boolean;
    jobId: string;
  }> {
    const start = this.ptys.beginStart(options.id, options.sender);
    try {
      // A shell PTY at the task id (stray) or a previous attach client: either
      // way the new attach replaces it.
      await this.ptys.remove(options.id);

      const { jobId, cwd, env, claudePath } = await this.ensureTaskSessionFor(options.id, {
        isDark: options.isDark,
      });
      start.assertWanted();

      this.spawnAttach({
        id: options.id,
        jobId,
        cwd,
        cols: options.cols,
        rows: options.rows,
        env,
        claudePath,
        taskId: options.id,
        sender: options.sender,
      });

      return { reattached: false, isDirectSpawn: true, jobId };
    } finally {
      start.end();
    }
  }

  /**
   * Attach the task's session for its conversation: `attach`, but to a terminal
   * main reads (`ptyRegistry.readScreen(taskId)`) in place of a pane. False,
   * with nothing attached, while the session still runs as the terminal shows
   * it: it changes over between turns only.
   */
  async attachBridge(taskId: string, bridge: BridgeHooks): Promise<boolean> {
    // No `beginStart`: a kill for the id is that of the pane this takes over from.
    const assertWanted = () => {
      // Sessions may show in their terminals again by now: the id is the pane's then.
      if (!bridge.isWanted() || !this.isConversation(taskId))
        throw new SupersededStartError(taskId);
    };
    assertWanted();
    await this.ptys.remove(taskId);
    let session = await this.ensureTaskSessionFor(taskId, {});
    if (!isClaudeVersionAtLeast(...CONVERSATION_CLAUDE_VERSION)) {
      throw new ConversationUnsupportedError();
    }
    if (!this.isOnCurrentSettings(taskId)) {
      session = await this.ops.queueStart(
        taskId,
        // One without a process reads its settings file only as it wakes.
        unlessShelved(taskId, (signal) =>
          this.startNow(taskId, { reload: true, wakeStopped: true }, signal),
        ),
        { deadlineMs: RESTART_START_DEADLINE_MS },
      );
    }
    assertWanted();
    if (!this.isOnCurrentSettings(taskId)) return false;
    this.spawnAttach({ id: taskId, taskId, ...session, ...BRIDGE_GRID, bridge });
    return true;
  }

  /**
   * Show Claude Code's workspace trust prompt in the task pane (plain `claude` in
   * the trust root), or to `bridge`. True once accepted: the prompt is then closed
   * without an exit event so the pane can start the session in its place. False
   * when it exits or is killed first.
   */
  async runTrustPrompt(options: {
    id: string;
    cols: number;
    rows: number;
    isDark?: boolean;
    sender?: WebContents;
    bridge?: BridgeHooks;
  }): Promise<boolean> {
    const root = this.untrustedRoots.get(options.id);
    if (!root) return false;
    const start = this.ptys.beginStart(options.id, options.sender);
    try {
      if (await isWorkspaceTrusted(startHomeOf(options.id), root)) {
        this.untrustedRoots.delete(options.id);
        return true;
      }
      const claudePath = await findClaudePath();
      if (!claudePath) return false;
      await this.ptys.remove(options.id);
      start.assertSamePage();
      // Killed while it awaited: the user left the task, which is a decline.
      // A conversation says so itself; the kill is that of the pane before it.
      if (options.bridge ? !options.bridge.isWanted() : start.superseded) return false;
      // Awaited, so the start lasts as long as the prompt does.
      return await this.showTrustPrompt(options, root, claudePath);
    } finally {
      start.end();
    }
  }

  /** Detach a conversation from its session; a pane's client at its id stays. */
  async closeBridge(taskId: string): Promise<void> {
    if (this.ptys.isKind(taskId, 'bridge')) await this.ptys.remove(taskId);
  }

  /** `runTrustPrompt`, in the terminal the task's conversation reads. */
  runBridgeTrustPrompt(taskId: string, bridge: BridgeHooks): Promise<boolean> {
    return this.runTrustPrompt({ id: taskId, ...BRIDGE_GRID, bridge });
  }

  /** runTrustPrompt's prompt process, once it is still wanted. */
  private showTrustPrompt(
    options: {
      id: string;
      cols: number;
      rows: number;
      isDark?: boolean;
      sender?: WebContents;
      bridge?: BridgeHooks;
    },
    root: string,
    claudePath: string,
  ): Promise<boolean> {
    const { bridge } = options;
    const home = startHomeOf(options.id);
    // Agent kind: it dies with its page, and its removal leaves the task's
    // activity entry alone; no task id, so keystrokes here never count as an
    // interrupt.
    const prompt = this.ptys.spawn({
      id: options.id,
      kind: bridge ? 'bridge' : 'agent',
      file: claudePath,
      args: bridge ? ['--ax-screen-reader'] : [],
      cwd: root,
      cols: options.cols,
      rows: options.rows,
      env: buildClaudeEnv(home, options.isDark ?? this.lastIsDark, root),
      hooks: bridge && { onData: bridge.onOutput },
      owner: options.sender ?? null,
      quietExit: true,
    });

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (trusted: boolean) => {
        if (settled) return;
        settled = true;
        clearInterval(poll);
        if (trusted) {
          this.untrustedRoots.delete(options.id);
          if (prompt.isCurrent()) void this.ptys.remove(options.id);
        }
        resolve(trusted);
      };
      const poll = setInterval(() => {
        void isWorkspaceTrusted(home, root).then((trusted) => {
          if (trusted) settle(true);
        });
      }, TRUST_POLL_MS);
      void prompt.exited.then(() => settle(false));
    });
  }

  /**
   * Attach to a session that belongs to no task (started outside Dash). No
   * hooks are written — the worktree's settings file is not Dash's to edit.
   */
  async attachForeign(options: {
    job: ClaudeJob;
    cwd: string;
    cols: number;
    rows: number;
    isDark?: boolean;
    sender?: WebContents;
  }): Promise<{ id: string }> {
    const { home, id: jobId } = options.job;
    const id = sessionPtyId(refOf(options.job));
    const start = this.ptys.beginStart(id, options.sender);
    try {
      await this.ptys.remove(id);
      const claudePath = await findClaudePath();
      if (!claudePath) {
        throw new IpcError(
          'Claude CLI not found. Install with: npm install -g @anthropic-ai/claude-code',
          'UNSUPPORTED_CLI',
        );
      }
      start.assertWanted();
      this.spawnAttach({
        id,
        jobId,
        cwd: options.cwd,
        cols: options.cols,
        rows: options.rows,
        env: buildClaudeEnv(home, options.isDark ?? true),
        claudePath,
        taskId: null,
        sender: options.sender,
      });
      return { id };
    } finally {
      start.end();
    }
  }

  /**
   * Stop the task's session (`claude stop`); the attach client goes with it. A
   * start in flight is waited for first (the op queue), so the job it is about to
   * record is the one stopped. `whileRunning` runs after that wait, and again right before the
   * stop: closing the attach client takes a while, and the session goes on working.
   */
  stop(taskId: string, reason: SleepReason, whileRunning?: () => Promise<void>): Promise<void> {
    return this.ops.run(taskId, 'stop', async () => {
      await whileRunning?.();
      dropTaskInbox(taskId);
      await this.ptys.remove(taskId, { notify: 'exit' });
      const job = jobOf(databaseService.getTask(taskId));
      if (!job) return;
      await whileRunning?.();
      await supervisorService.stop(job);
      databaseService.markTaskSessionStopped(taskId);
      telemetryService.capture('session_slept', { reason });
      devMemoryLog.event('session.slept', { taskId, reason });
    });
  }

  /**
   * Forget the task's session (`claude stop` + `claude rm`; the transcript is
   * kept). Task delete uses this; the next open of an archived-then-restored
   * task starts a fresh job that resumes the recorded session id. Waits for a
   * start in flight first, and runs `whileRunning` as stop does. `wouldNotStop` hears of a session
   * that may run on. `discard`, which gets rid of the task, runs either way, before any start that
   * waits behind this one: a start then finds no task, not a folder being deleted.
   */
  remove<T>(
    taskId: string,
    {
      whileRunning,
      wouldNotStop,
      discard,
    }: {
      whileRunning: () => Promise<void>;
      wouldNotStop: (err: unknown) => void;
      discard: () => Promise<T>;
    },
  ): Promise<T> {
    return this.ops.run(taskId, 'remove', async () => {
      try {
        await whileRunning();
        await this.removeNow(taskId, whileRunning);
      } catch (err) {
        wouldNotStop(err);
      }
      return discard();
    });
  }

  /** Rejects when the session may still run; one that stopped and only stays listed is gone. */
  private async removeNow(taskId: string, whileRunning: () => Promise<void>): Promise<void> {
    dropTaskInbox(taskId);
    await this.ptys.remove(taskId);
    const task = databaseService.getTask(taskId);
    const job = jobOf(task);
    try {
      if (!task || !job) return;
      await whileRunning();
      // Before the job goes, and with it what names the session it is in.
      const sessionId = currentSessionId(task);
      const stopped = await supervisorService
        .stop(job)
        .then(() => true, caughtAs('taskSessions.removeStop', false));
      try {
        await supervisorService.remove(job);
      } catch (err) {
        if (!stopped) throw err;
        caught(
          'taskSessions.removeStopped',
          err,
          `task ${taskId}'s session stopped, but stays listed`,
        );
        return;
      }
      setTaskSession(taskId, { jobId: null, sessionId });
    } finally {
      // Last: a listing during the stop or rm can make the entry again.
      activityMonitor.unregister(taskId);
      contextUsageService.forgetJob(taskId);
      claudeBillingService.forget(taskId);
    }
  }

  /**
   * Whether a hook posted for `id` is one of Dash's task sessions (the hook
   * server's gate). Hooks are keyed by task id and fire for a task's session
   * whether or not an attach client is open, so a task with a recorded
   * supervisor job is always accepted, and its activity entry made. Never while
   * the task's session is being removed: the dying session's last hooks would
   * bring back an entry (and a "finished" notice) for a task about to go.
   */
  isHookTarget(id: string): boolean {
    if (this.ops.isRemoving(id)) return false;
    if (this.ptys.has(id) || activityMonitor.has(id)) return true;
    const task = databaseService.getTask(id);
    if (!task?.jobId || databaseService.isTaskShelved(task)) return false;
    activityMonitor.ensure(id);
    return true;
  }

  /**
   * Re-dispatch the task's session for a changed environment: stop and rm the
   * job, so the next start resumes the session id in a fresh one (`fresh`: a new
   * conversation). A start in flight is waited for, then its job restarted.
   */
  async restart(taskId: string, opts: { fresh?: boolean } = {}): Promise<void> {
    await this.tellRefusal(
      taskId,
      this.ops.run(taskId, 'restart', () =>
        // A pane that asked attaches again by itself; a conversation is told to.
        this.restartNow(taskId, { ...opts, reattach: this.ptys.isKind(taskId, 'bridge') }),
      ),
    );
  }

  /**
   * `restart`, its failure told to the person: here, as the app, dashctl and an
   * agent restarting itself all pass here, and the last has nobody to answer.
   * `unanswered`: the prompt of a caller that can't hear it was refused.
   */
  private async tellRefusal<T>(
    taskId: string,
    restart: Promise<T>,
    {
      tell = (failure) => tellRestartFailures([failure]),
      unanswered,
    }: { tell?: (failure: RestartFailure) => void; unanswered?: string } = {},
  ): Promise<T> {
    try {
      return await restart;
    } catch (err) {
      // An untrusted folder is asked about as the task opens; a cancelled start's task was closed;
      // only a caller gives a prompt, and hears of it, unless it is `unanswered`.
      const isPromptRefused = err instanceof PromptWaitsError;
      const answered =
        err instanceof UntrustedWorkspaceError ||
        (isPromptRefused && unanswered === undefined) ||
        (err instanceof IpcError && err.code === 'CANCELLED');
      const task = databaseService.getTask(taskId);
      if (task && !answered) {
        tell({
          taskId,
          name: task.name,
          reason: errorResponse(err).error,
          ...(isPromptRefused && { prompt: unanswered }),
        });
      }
      throw err;
    }
  }

  /** Returns the prompt its session was given and the next one isn't, though it may be unread. */
  private async restartNow(
    taskId: string,
    opts: {
      reattach?: boolean;
      fresh?: boolean;
      /** Only because nobody has written to it: one that has a conversation after all is left as it is. */
      unwritten?: boolean;
      /**
       * Its conversation is about to move: only between turns and while that is still
       * wanted, else the session is left as it is, and only once the session has ended.
       */
      moves?: { isWanted: () => boolean };
      signal?: AbortSignal;
    } = {},
  ): Promise<PromptNotSent | null> {
    const call = { signal: opts.signal };
    await this.takeUpJob(taskId, call);
    const before = databaseService.getTask(taskId);
    // Refused before anything of the session ends.
    if (before?.jobId) assertEnvReadable(taskId);
    if (before?.jobId && !opts.fresh) hasConversation(before);
    // The next session reports its own inbox and mode at SessionStart, and its
    // model at its first status line: it may run another (a model change restarts).
    dropTaskInbox(taskId);
    activityMonitor.clearPermissionMode(taskId);
    contextUsageService.forgetJob(taskId);
    for (const listener of this.restartListeners) listener(taskId);
    await this.ptys.remove(taskId, { notify: opts.reattach ? 'reattach' : 'exit' });
    const task = databaseService.getTask(taskId);
    if (!task) return null;
    const job = jobOf(task);
    if (!job) {
      // No job to stop; a fresh start still mustn't resume the recorded (or
      // the folder's newest) conversation.
      if (opts.fresh) {
        setFreshStart(taskId, true);
        if (owedCopy(taskId)) databaseService.setForkedFrom(taskId, null);
        setTaskSession(taskId, { jobId: null, sessionId: null });
      }
      return null;
    }
    let sessionId = currentSessionId(task);
    try {
      sessionId = (await supervisorService.find(job, call))?.sessionId ?? sessionId;
    } catch {
      // Listing unavailable — what the job's own files or Dash's record say is the best we have.
    }
    // Before the job goes, and its state with it.
    await supervisorService.noteRemoteControl(taskId, job);
    // Asked last: a first message can have come during the listing.
    if (opts.unwritten && taskConversation(databaseService.getTask(taskId) ?? task).exists !== 'no')
      return null;
    if (opts.moves && (isMidTurn(taskId) || !opts.moves.isWanted())) return null;
    // Asked to, or a session that never took a turn: it has no transcript, and
    // `--resume` of it fails the job ("source session … not found").
    const current = sessionId;
    const goesOn = () => !!current && hasConversation(task, current);
    let startsFresh = opts.fresh || (!!current && !goesOn());
    const isAskedFresh = opts.fresh && !opts.unwritten;
    const forgetsCopy = opts.fresh && owedCopy(taskId) !== null;
    const given = await retireJob(taskId, job, current, {
      ...call,
      dropsPrompt: isAskedFresh,
      hasEnded: async () => {
        if (opts.moves) await assertEnded(job.home, { jobId: job.id, sessionId: null });
      },
      goesOnIn: () => {
        // The session may have come to its prompt until it stopped.
        const hasTaken = startsFresh && !isAskedFresh && goesOn();
        if (hasTaken && !opts.fresh) startsFresh = false;
        // Marked with the write: the deadline can pass before the job is gone.
        if (startsFresh) setFreshStart(taskId, true);
        return startsFresh ? null : sessionId;
      },
    });
    if (forgetsCopy) databaseService.setForkedFrom(taskId, null);
    // A new conversation: the old one's context and cost no longer apply.
    if (opts.fresh) contextUsageService.unregister(taskId);
    telemetryService.capture('session_restarted');
    if (given?.fate === 'unsure') return leftOut('unsure', given.text);
    return isAskedFresh && given?.fate === 'unread' ? leftOut('dropped', given.text) : null;
  }

  /** The prompt a restart now would send again: on the row, or with a job that hasn't read it. */
  private async waitingPrompt(taskId: string): Promise<string | null> {
    const task = databaseService.getTask(taskId);
    const job = jobOf(task);
    if (!task || !job) return databaseService.getPendingPrompt(taskId);
    const given = await givenPrompt(task, job, currentSessionId(task));
    return given?.fate === 'unread' ? given.text : null;
  }

  /** Throws PromptWaitsError where a restart with `prompt` would be refused as things are. */
  async assertTakesPrompt(taskId: string, prompt: string): Promise<void> {
    const name = databaseService.getTask(taskId)?.name ?? taskId;
    assertGoTogether(name, await this.waitingPrompt(taskId), prompt);
  }

  /**
   * Restart the task's session and start it again as one session start (the
   * control API's tasks.restart). An open pane is told to re-attach, and its
   * start waits for this one, so it attaches to the fresh job. `fresh` starts
   * a new conversation; `prompt` is submitted as the new job's first message, after
   * one still unread, which `fresh` has it replace. Refused, with nothing ended, where the
   * two can't go together.
   * `tell` takes a failure the caller tells the person of itself, with others.
   * `isQueued`: whoever asked has had their answer, so that refusal goes to the person, with the prompt.
   */
  async restartAndStart(
    taskId: string,
    opts: {
      fresh?: boolean;
      prompt?: string;
      isQueued?: boolean;
      tell?: (failure: RestartFailure) => void;
    } = {},
  ): Promise<Restarted> {
    let promptNotSent = null as PromptNotSent | null;
    /** From here on a failure finds the prompts where the next start does. */
    let isRestarted = false as boolean;
    try {
      const started = await this.tellRefusal(
        taskId,
        this.ops.queueStart(
          taskId,
          unlessShelved(taskId, async (signal) => {
            if (opts.prompt && !opts.fresh) {
              await this.takeUpJob(taskId, { signal });
              await this.assertTakesPrompt(taskId, opts.prompt);
            }
            promptNotSent = await this.restartNow(taskId, {
              reattach: true,
              fresh: opts.fresh,
              signal,
            });
            isRestarted = true;
            if (opts.prompt && opts.fresh) {
              const waited = replacePendingPrompt(taskId, opts.prompt);
              if (waited !== null) promptNotSent = leftOut('dropped', waited);
            } else if (opts.prompt) addPendingPrompt(taskId, opts.prompt);
            return this.startNow(taskId, {}, signal);
          }),
          { deadlineMs: RESTART_START_DEADLINE_MS },
        ),
        { tell: opts.tell, unanswered: opts.isQueued ? opts.prompt : undefined },
      );
      return { jobId: started.jobId, promptNotSent: promptNotSent ?? started.promptNotSent };
    } catch (err) {
      if (err instanceof UntrustedWorkspaceError) return { needsTrust: err.root, promptNotSent };
      throw isRestarted ? withPromptsTold(taskId, err, promptNotSent) : err;
    }
  }

  /**
   * After a change to how the task launches: restart the session it has, or null
   * where it has none or was archived meanwhile, whose next start takes the change.
   * Asked at its turn in the queue: a start under way launches as the task was.
   * `remoteControl` is stored in that same turn, once the job that goes had its own
   * last word on it stored.
   */
  async relaunch(
    taskId: string,
    { remoteControl }: { remoteControl?: boolean } = {},
  ): Promise<Restarted | null> {
    let promptNotSent = null as PromptNotSent | null;
    let isRestarted = false as boolean;
    const work = async (signal: AbortSignal) => {
      await this.takeUpJob(taskId, { signal });
      const task = databaseService.getTask(taskId);
      const hasJob = !!task?.jobId && !databaseService.isTaskShelved(task);
      if (hasJob) {
        promptNotSent = await this.restartNow(taskId, { reattach: true, signal });
        isRestarted = true;
      }
      if (remoteControl !== undefined) remoteControlService.want(taskId, remoteControl);
      return hasJob ? this.startNow(taskId, {}, signal) : null;
    };
    try {
      const started = await this.tellRefusal(
        taskId,
        // Not a start others join: it may start none.
        this.ops.runWithin(taskId, 'restart', work, RESTART_START_DEADLINE_MS),
      );
      return (
        started && {
          jobId: started.jobId,
          promptNotSent: promptNotSent ?? started.promptNotSent,
        }
      );
    } catch (err) {
      if (err instanceof UntrustedWorkspaceError) return { needsTrust: err.root, promptNotSent };
      throw isRestarted ? withPromptsTold(taskId, err, promptNotSent) : err;
    }
  }

  /**
   * After a choice of the task's own account: a session nobody has written to,
   * in another account, ends, and one that ran starts again in the new. Asked at
   * its turn in the queue: a start under way may land in the old account, and a
   * first message sent meanwhile keeps the session. `undo` runs when it fails,
   * before a start that waits behind it asks where to go.
   */
  async followAccount(taskId: string, undo: () => void): Promise<void> {
    const follow = async (signal: AbortSignal) => {
      const task = databaseService.getTask(taskId);
      if (!task || !startsElsewhere(task)) return;
      const job = jobOf(task);
      // Listed now: the last listing can be from before a job that has just started.
      const isUp =
        job !== null &&
        !databaseService.isTaskShelved(task) &&
        isJobRunning(await supervisorService.find(job, { signal }));
      await this.restartNow(taskId, { reattach: isUp, fresh: true, unwritten: true, signal });
      if (isUp) await this.startNow(taskId, {}, signal);
    };
    const followOrUndo = (signal: AbortSignal) =>
      follow(signal).catch((err: unknown) => {
        // An untrusted folder is asked about in the task's pane, as at any start.
        if (err instanceof UntrustedWorkspaceError) return;
        undo();
        throw err;
      });
    await this.ops.runWithin(taskId, 'restart', followOrUndo, RESTART_START_DEADLINE_MS);
  }

  /**
   * Move the task's conversation to the account `to` and go on with it there, at
   * its turn in the queue; `busy` when a turn runs, and nothing was done.
   * `ownAccount`: what the task sets itself from then on; undefined leaves that.
   * `isWanted`: asked right before the session here ends, and right before the
   * conversation is on the other account; `calledOff` when it no longer is.
   *
   * Only on the person's own word for this one task, as its history is then sent
   * on that account. Claude Code may ask them again in the terminal: that is
   * theirs to answer, so nothing here answers it, or starts the session once more.
   *
   * Until the new session is dispatched, whatever fails puts all back.
   */
  moveConversation(
    taskId: string,
    to: ClaudeHome,
    ownAccount: string | undefined,
    isWanted: () => boolean,
  ): Promise<'moved' | 'busy' | 'calledOff'> {
    // No deadline over the whole: files still being copied would meet the next start.
    return this.ops.run(taskId, 'restart', async () => {
      await requireSupportedClaude();
      await dropSpare(taskId, { again: true });
      assertNoSpare(taskId);
      // Dash has just started, and doesn't know yet what the session does.
      if (!activityMonitor.has(taskId)) await supervisorService.refresh('move');
      const task = databaseService.getTask(taskId);
      if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
      if (databaseService.isTaskShelved(task)) {
        throw new IpcError('Restore the task first, then move its conversation.', 'CONFLICT');
      }
      // What would refuse the start there, before anything of the session here ends.
      assertEnvReadable(taskId);
      checkExtraArgs(task.extraArgs);
      const plan = planMove(task, to);
      if (plan === 'here') return 'moved';
      this.movingBetween.set(taskId, [homeOf(task).id, to.id]);
      try {
        await assertLists(to);
        if (isMidTurn(taskId)) return 'busy';
        if (plan === 'none') throw new NothingToMoveError();
        await this.restartNow(taskId, { reattach: true, moves: { isWanted } });
        const stopped = databaseService.getTask(taskId);
        if (!isWanted()) return 'calledOff';
        if (!stopped || stopped.jobId) return 'busy';
        // Asked again: /clear can have taken it on to another session until it stopped.
        const move = planMove(stopped, to);
        if (move === 'here') return 'moved';
        if (move === 'none') throw new NothingToMoveError();
        // Another process than the task's job, as `claude --resume` in a terminal.
        await assertEnded(move.from, { jobId: null, sessionId: move.sessionId });
        return await this.moveStopped(stopped, move, to, ownAccount, isWanted);
      } finally {
        this.movingBetween.delete(taskId);
        this.ports.taskListChanged(task.projectId);
      }
    });
  }

  /** `moveConversation` from where the session has ended. */
  private async moveStopped(
    { id: taskId, name }: StoredTask,
    { from, sessionId, transcript, target }: PlannedMove,
    to: ClaudeHome,
    ownAccount: string | undefined,
    isWanted: () => boolean,
  ): Promise<'moved' | 'calledOff'> {
    const ownBefore = readLevel('account', { scope: 'task', id: taskId }).own;
    const isIn = (home: ClaudeHome, account?: string | null) => {
      const [here, spare] = home === to ? [target, transcript] : [transcript, target];
      placeConversation(taskId, {
        home: home.id,
        sessionId,
        transcript: here,
        spare,
        account,
      });
      if (account !== undefined) tellLevelChanged('account');
    };
    isIn(from);
    try {
      await copyConversation(transcript, target);
      // One can have been made since the plan.
      assertNoCopyOwed(sessionId);
    } catch (err) {
      await dropSpare(taskId);
      if (err instanceof IpcError) throw err;
      throw new IpcError(
        `${reasonOf(err)} while copying the conversation. It stays where it is.`,
        'UNAVAILABLE',
        { cause: err },
      );
    }
    if (!isWanted()) {
      await dropSpare(taskId);
      return 'calledOff';
    }
    isIn(to, ownAccount);
    setUnheardSinceMove(taskId, true);
    try {
      await withDeadline((signal) => this.startNow(taskId, {}, signal), START_DEADLINE_MS);
    } catch (err) {
      // An untrusted folder is asked about in the task's pane, as at any start.
      if (!(err instanceof UntrustedWorkspaceError)) {
        const left = this.mayHaveStarted(taskId, err)
          ? 'unknown'
          : await this.settleFailedStart(taskId, sessionId, to, err);
        if (left === 'none') {
          setUnheardSinceMove(taskId, false);
          isIn(from, ownAccount === undefined ? undefined : ownBefore);
          await dropSpare(taskId);
          throw err;
        }
        // It may be under way there, so there is no going back: its next start is there too.
        caught('taskSessions.moveStart', err);
        if (left !== 'runs' && !(err instanceof SupersededStartError)) {
          tellRestartFailures([{ taskId, name, reason: errorResponse(err).error }]);
        }
      }
    }
    await dropSpare(taskId);
    return 'moved';
  }

  /** Whether a start that failed can have left a session of the task's running. */
  private mayHaveStarted(taskId: string, err: unknown): boolean {
    if (databaseService.getTask(taskId)?.jobId) return true;
    if (err instanceof StartDeadlineError || err instanceof SupersededStartError) return true;
    // Killed for taking too long: what it had asked of the supervisor may still come.
    return (
      err instanceof DispatchError && (err.cause as { killed?: boolean } | null)?.killed === true
    );
  }

  /**
   * What a failed start left in `home`, where a session would resume the
   * conversation. Only `none` lets that go back. `runs`: its session is up all the
   * same, and is the task's. `unknown`: it may run, which includes a named job that will not end.
   */
  private async settleFailedStart(
    taskId: string,
    sessionId: string,
    home: ClaudeHome,
    err: unknown,
  ): Promise<'none' | 'runs' | 'unknown'> {
    // Failed before Claude Code was asked.
    if (!(err instanceof DispatchError)) return 'none';
    const id = parseDispatchOutput(err.output);
    if (!id) {
      const running = await runningJob(home, sessionId);
      if (typeof running === 'string') return running;
      setTaskSession(taskId, {
        jobId: running.jobId,
        sessionId,
        home: home.id,
        promptSent: true,
      });
      return 'runs';
    }
    const job = { home, id };
    await supervisorService.stop(job).catch(caughtAs('taskSessions.failedStop', undefined));
    try {
      await assertEnded(home, { jobId: id, sessionId });
    } catch (running) {
      caught('taskSessions.failedRuns', running);
      setTaskSession(taskId, { jobId: id, sessionId, home: home.id, promptSent: true });
      return 'unknown';
    }
    await supervisorService.remove(job).catch(caughtAs('taskSessions.failedRemove', undefined));
    return 'none';
  }

  /**
   * Restart the task's job in place (`claude respawn`) so it reads its settings
   * file again: same job, conversation and folder (verified live, 2.1.337). A
   * job that starts on another file is replaced by a dispatch that resumes its
   * conversation instead. Only a job between turns; one that is working or
   * asking is left as it is. An open pane re-attaches.
   */
  async reload(taskId: string): Promise<void> {
    await this.ops.queueStart(
      taskId,
      unlessShelved(taskId, async (signal) => {
        await this.ptys.remove(taskId, { notify: 'reattach' });
        return this.startNow(taskId, { reload: true }, signal);
      }),
      { deadlineMs: RESTART_START_DEADLINE_MS },
    );
  }

  /**
   * Type `payload` into an agent PTY, then press Enter separately 100 ms later,
   * so Claude Code's input handler takes the keystroke as its own event instead
   * of part of the typed text. Resolves after the Enter.
   */
  private typeAndSubmit(id: string, payload: string): Promise<void> {
    this.ptys.write(id, payload);
    return new Promise((resolve) => {
      setTimeout(() => {
        this.ptys.write(id, '\r');
        resolve();
      }, SUBMIT_ENTER_DELAY_MS);
    });
  }

  /**
   * Turn on remote control in the task's session: its link arrives through the
   * job's state. Not while one is awaited: `/rc` in a session that connects just
   * then opens Claude Code's panel, which takes the keys typed next.
   */
  async enableRemoteControl(taskId: string): Promise<void> {
    if (!this.ptys.has(taskId) || this.typingRc.has(taskId)) return;
    if (remoteControlService.isAwaited(taskId)) return remoteControlService.askAgain(taskId);
    this.typingRc.add(taskId);
    try {
      await this.typeRc(taskId);
      remoteControlService.expectLink(taskId);
    } finally {
      this.typingRc.delete(taskId);
    }
  }

  /** A conversation types it among the person's own input, checked against the screen as that is. */
  private async typeRc(taskId: string): Promise<void> {
    if (this.ptys.isKind(taskId, 'bridge')) return this.ports.conversation.run(taskId, '/rc');
    refuseWhileAsking(taskId);
    void this.typeAndSubmit(taskId, '/rc');
  }

  /**
   * Turn off remote control, at its turn in the queue: a start under way has read
   * what was wanted before. A link the session has, or may still have, only the
   * session can drop: `/rc` opens Claude Code's panel in the pane for the person to
   * disconnect it, which the next listing sees. `mayStillBeOn`: off from the next
   * session on, while the one that runs can't be told to be.
   */
  async disableRemoteControl(taskId: string): Promise<{ panel: boolean; mayStillBeOn?: true }> {
    const off = await this.ops.run(taskId, 'settings', async () => {
      if (remoteControlService.mayBeLinked(taskId)) return { panel: true };
      // The link of a typed `/rc` would turn it on again, over what is stored here.
      if (remoteControlService.isExpected(taskId)) {
        throw new IpcError('It is still connecting. Turn it off once it is on.', 'UNAVAILABLE');
      }
      const { state } = remoteControlService.statusOf(taskId);
      remoteControlService.want(taskId, false);
      return { panel: false, ...(state !== 'off' && { mayStillBeOn: true as const }) };
    });
    if (!off.panel) return off;
    if (!this.ptys.has(taskId)) {
      throw new IpcError('Open the task first: its session has to disconnect it.', 'UNAVAILABLE');
    }
    await this.typeRc(taskId);
    return off;
  }

  /**
   * Quit: end every PTY, in parallel (about one grace window). Task sessions run
   * on unless the stop-on-quit setting, which `claude stop`s each (best effort).
   */
  async quit(): Promise<void> {
    // A start still dispatching: with stop-on-quit, its job is undone if
    // it lands before Dash exits; without, it is recorded (sessions outlive Dash).
    this.quitting = true;
    const pending: Promise<void>[] = [this.ptys.killAll()];
    // Bulk cleanup — don't rely on onExit during shutdown
    activityMonitor.stop();
    if (this.stopOnQuit) {
      try {
        for (const task of databaseService.getTasksWithSessions()) {
          const job = jobOf(task);
          if (job && !task.shelved) {
            pending.push(
              supervisorService.stop(job).then(
                () => {
                  databaseService.markTaskSessionStopped(task.id);
                  telemetryService.capture('session_slept', { reason: 'quit' });
                },
                (err) =>
                  caught(
                    'taskSessions.stopOnQuit',
                    err,
                    `task ${task.id}'s session was not stopped`,
                  ),
              ),
            );
          }
        }
      } catch (err) {
        caught('taskSessions.quitTasks', err, 'the tasks were not read');
      }
    }
    await Promise.all(pending);
  }
}

/** The app's task sessions. */
export const taskSessionService = new TaskSessionService(ptyRegistry);
