import type { ActivityError } from '@shared/activity';
import type { RateLimits, UsageLimitHit } from '@shared/rateLimits';
import type { SessionPermissionMode } from '@shared/types';
import { unwiredPort } from '@main/utils/unwiredPort';

/** A tool call as a hook names it; `agentId` for a subagent's. */
export interface HookToolCall {
  toolName: string;
  toolInput?: Record<string, unknown>;
  agentId?: string;
  /** The MCP server an MCP tool's call goes to, as its hooks name it. */
  mcpServer?: string;
}

/** An MCP elicitation as its hooks name it: by its server alone; `agentId` for a subagent's. */
export interface HookElicitation {
  server: string;
  agentId?: string;
}

/** What Dash's mod posts of a session shown as a conversation (`/mod/live`). */
export interface ModPosts {
  /** Whether `token` is the one the task's session was given. */
  isFrom(taskId: string, token: string): boolean;
  /**
   * Its answer, null for a post of another shape. `isTaken` is false when text
   * before the update was missed, so all of it is to be sent; `isWatched` says
   * whether a window shows it.
   */
  take(taskId: string, payload: unknown): { isTaken: boolean; isWatched: boolean } | null;
}

/** ActivityMonitor as the hooks move it: each hook sets its task's state. */
export interface HookActivity {
  notePermissionMode(ptyId: string, mode: SessionPermissionMode): void;
  /** A turn runs; `turn`: its id, when the hook names one (hookTurnId);
   *  `reported`: the subagents whose end it reports (reportedAgentIds). */
  setBusy(
    ptyId: string,
    opts?: { selfStarted?: boolean; turn?: string; reported?: readonly string[] },
  ): void;
  setIdle(ptyId: string): void;
  setWaitingForPermission(
    ptyId: string,
    tool?: { toolName: string; toolInput?: Record<string, unknown> },
  ): void;
  /** A call asks permission (PermissionRequest); `answersReported`: the
   *  session's hooks report the answer (hookEndpoints.answersReported);
   *  `interruptsReported`: and the interrupt a deny is (interruptsReported). */
  openPermissionPrompt(
    ptyId: string,
    call: HookToolCall,
    opts: { answersReported: boolean; interruptsReported?: boolean },
  ): void;
  /** An MCP server asks the person for input (Elicitation). */
  openElicitation(ptyId: string, ask: HookElicitation, opts: { answersReported: boolean }): void;
  /** An elicitation was answered, accepted or not (ElicitationResult). */
  answerElicitation(ptyId: string, ask: HookElicitation): void;
  /** A question was answered (AskUserQuestion's end). */
  answerQuestion(ptyId: string, call: HookToolCall): void;
  /** A notification says a prompt was answered; `server`: the MCP server it names. */
  resumeFromWait(ptyId: string, server?: string): void;
  /** True when the turn just ended (the desktop notification's cue); `turn`:
   *  the one a Stop names (hookTurnId). */
  endTurn(ptyId: string, running?: readonly string[], turn?: string): boolean;
  setToolStart(ptyId: string, toolName: string, toolInput?: Record<string, unknown>): void;
  /** A call ended, done or failed (PostToolUse, PostToolUseFailure). */
  setToolEnd(ptyId: string, call: HookToolCall): void;
  /** Every call of a batch resolved (PostToolBatch). */
  endToolBatch(ptyId: string, agentId?: string): void;
  /** An interrupt ended the main turn `turn` (Interrupt); `byUser`: a person
   *  stopped it; `denied`: by denying a permission prompt of it. */
  interruptTurn(ptyId: string, opts: { byUser: boolean; denied: boolean; turn?: string }): void;
  setError(ptyId: string, error: ActivityError): void;
  subagentStart(ptyId: string, agentId: string): void;
  subagentStop(ptyId: string, agentId: string, running?: readonly string[]): void;
  noteSubagentHook(ptyId: string): void;
  setCompacting(ptyId: string, compacting: boolean): void;
}

/** The accounts' usage limits as the hooks report them. */
export interface HookUsage {
  /** The limits a task's status line reports, its Claude session id, and that session's API time (LimitReadingsService.noteLimits). */
  noteLimits(
    taskId: string,
    sessionId: string,
    limits: RateLimits,
    apiMs: number,
  ): void | Promise<void>;
  /** The limit of the task's account is over (UsageLimitService.noteLimitOver). */
  noteLimitOver(taskId: string): void;
  /** A StopFailure said rate_limit: the hit, once per hit, and whose where there are several accounts; null when it's one already known. */
  noteRateLimited(
    ptyId: string,
    text: string | undefined,
  ): Promise<{ hit: UsageLimitHit; account: string | undefined } | null>;
  /** The toast or notification for a hit, `account` named where there are several (usageLimitState.limitNotice). */
  limitNotice(
    hit: UsageLimitHit,
    nowMs: number,
    opts?: { locale?: string; timeZone?: string; account?: string },
  ): { title: string; body: string };
  /** Keep a StopFailure or quota Notification as evidence (limitEventLog). */
  logLimitEvent(e: {
    event: string;
    payload: Record<string, unknown>;
    claudeVersion: string;
    rateLimits: RateLimits | undefined;
  }): void;
}

/** What the hook server tells the packages above it; main.ts connects them before hookServer.start(). */
export interface HookPorts {
  activity: HookActivity;
  /** A session's messaging inbox, from its hook headers (taskInbox.setTaskInbox). */
  setTaskInbox(
    taskId: string,
    inbox: { socket: string; token: string; transcriptPath: string | null },
  ): void;
  /** The session a hook or statusLine names, and its transcript (taskSessions.noteHookSession). */
  noteHookSession(taskId: string, payload: Record<string, unknown>): void;
  usage: HookUsage;
  /** A tool call of the session, or of a subagent, finished (PostToolUse,
   *  or PostToolUseFailure with its error text as the response): review
   *  links a PR it opened (review's appLinkCreatedPrs). */
  noteToolEnd(
    taskId: string,
    call: { name: string; input: unknown; response: unknown },
  ): void | Promise<void>;
  mod: ModPosts;
  /** Whether a hook posted for `id` is one of Dash's task sessions; a post for none is refused. */
  isHookTarget(id: string): boolean;
}

const none = () => {};

/** Ports that do nothing: what each answers before its service starts (and a test's base). */
export const noopHookPorts = (): HookPorts => ({
  activity: {
    notePermissionMode: none,
    setBusy: none,
    setIdle: none,
    setWaitingForPermission: none,
    openPermissionPrompt: none,
    openElicitation: none,
    answerElicitation: none,
    answerQuestion: none,
    resumeFromWait: none,
    endTurn: () => false,
    setToolStart: none,
    setToolEnd: none,
    endToolBatch: none,
    interruptTurn: none,
    setError: none,
    subagentStart: none,
    subagentStop: none,
    noteSubagentHook: none,
    setCompacting: none,
  },
  setTaskInbox: none,
  noteHookSession: none,
  noteToolEnd: none,
  mod: { isFrom: () => false, take: () => null },
  isHookTarget: () => true,
  usage: {
    noteLimits: none,
    noteLimitOver: none,
    noteRateLimited: async () => null,
    limitNotice: () => ({ title: '', body: '' }),
    logLimitEvent: none,
  },
});

/** Until hookServer.connect: each does nothing, and the first says the server is not wired. */
export const NO_HOOK_PORTS: HookPorts = unwiredPort('hookServer', noopHookPorts());
