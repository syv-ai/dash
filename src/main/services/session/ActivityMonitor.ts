import { EventEmitter } from 'events';
import { isDeepStrictEqual } from 'util';
import { broadcast } from '@main/utils/broadcast';
import type { ActivityState, ActivityInfo, ToolActivity, ActivityError } from '@shared/activity';
import type { SessionPermissionMode } from '@shared/types';
import type { HookElicitation, HookToolCall } from '@main/services/claude';
import type { SupervisorActivity } from './supervisorSession';

/** When a task's session last spoke, and since when it waits; epoch ms, null when not known. */
export interface ActivityTiming {
  /** The last hook from the session (a prompt, a tool call, a turn's end). */
  lastActiveAt: number | null;
  /** When the current wait began; null unless the task waits. */
  waitingSince: number | null;
}

/**
 * What is up on the task waiting for the person, with the label it shows: a
 * permission prompt (a question asks through one too) or an MCP elicitation.
 */
type OpenPrompt =
  | {
      kind: 'permission';
      call: HookToolCall;
      tool: ToolActivity;
      /** The session has the Interrupt hook, which says what a deny ended. */
      interruptsReported: boolean;
    }
  | { kind: 'elicitation'; ask: HookElicitation; tool: ToolActivity };

function promptAgent(p: OpenPrompt): string | undefined {
  return p.kind === 'permission' ? p.call.agentId : p.ask.agentId;
}

/** The keys Claude Code adds to a call's input when the person answers it. */
const ANSWER_KEYS: Readonly<Record<string, readonly string[]>> = {
  // The answered question's PostToolUse input carries them; its
  // PermissionRequest's doesn't (live, 2.1.354).
  AskUserQuestion: ['answers', 'annotations'],
};

/** A call's input as it was asked, without what its answer added. */
function askedInput(call: HookToolCall): Record<string, unknown> {
  const input = call.toolInput ?? {};
  const added = ANSWER_KEYS[call.toolName];
  if (!added) return input;
  return Object.fromEntries(Object.entries(input).filter(([k]) => !added.includes(k)));
}

/**
 * Whether a call's end is the prompted call's. PermissionRequest carries no
 * `tool_use_id`, so the call is known by its tool, agent and input: two
 * identical calls in one batch are one prompt each, and either end answers one.
 */
function endsPrompt(p: OpenPrompt, end: HookToolCall): boolean {
  return (
    p.kind === 'permission' &&
    p.call.toolName === end.toolName &&
    p.call.agentId === end.agentId &&
    isDeepStrictEqual(askedInput(p.call), askedInput(end))
  );
}

/** Whether an elicitation's result answers this prompt: an elicitation names only its server. */
function answersElicitation(p: OpenPrompt, ask: HookElicitation): boolean {
  return p.kind === 'elicitation' && p.ask.server === ask.server && p.ask.agentId === ask.agentId;
}

/** Whether a tool is one of the MCP server's (`mcp__<server>__<tool>`). */
function isServerTool(toolName: string, server: string): boolean {
  return toolName.startsWith(`mcp__${server}__`);
}

/** Whether a prompt asks about a call of the elicitation's server, in the same agent. */
function isServerCallPrompt(p: OpenPrompt, ask: HookElicitation): boolean {
  if (p.kind !== 'permission' || p.call.agentId !== ask.agentId) return false;
  return p.call.mcpServer !== undefined
    ? p.call.mcpServer === ask.server
    : isServerTool(p.call.toolName, ask.server);
}

/** Whether a prompt is an elicitation from the call's MCP server, in the same agent. */
function isCallElicitation(p: OpenPrompt, call: HookToolCall): boolean {
  if (p.kind !== 'elicitation' || p.ask.agentId !== call.agentId) return false;
  return call.mcpServer !== undefined
    ? call.mcpServer === p.ask.server
    : isServerTool(call.toolName, p.ask.server);
}

interface PtyActivity {
  pid: number;
  state: ActivityState;
  /** Last PTY output byte (noteData), for the safety valve. */
  lastPtyOutputTime: number;
  /** Last hook-driven state change, for the safety valve. */
  lastHookTime: number;
  /** Timestamp of the last supervisor reconcile that confirmed the state. */
  lastSupervisorTime: number;
  /** The call the work is on, or what a wait no `prompts` follow is on. While
   *  they hold the wait, the one in front names it instead (frontPrompt). */
  tool: ToolActivity | null;
  error: ActivityError | null;
  compacting: boolean;
  /** Reason shown with `stopped`/`waiting` (from the supervisor listing). */
  detail: string | null;
  /** The turn ended by the user's interrupt; reported while idle, cleared
   *  when the user starts the next turn. */
  interrupted: boolean;
  /** The main agent's own turn is running (a prompt or a main tool call,
   *  until Stop or an interrupt). `busy` can also mean subagents only. */
  mainTurn: boolean;
  /** The turn that runs, as its prompt's hook named it, or null when none does
   *  or it is unknown (a prompt's hook that never landed, an auto-resume, an
   *  older Claude Code). No other hook sets it: a subagent's name the turn that
   *  launched it, which may be over. */
  turn: string | null;
  /** The turn the last Stop named, or null when it named none or the session
   *  was reset since. */
  stoppedTurn: string | null;
  /** Background subagents in flight: ids from SubagentStart, minus
   *  SubagentStop, corrected by the running list Stop/SubagentStop carry.
   *  While any run, the task stays busy after the main turn ends. */
  subagents: Set<string>;
  /** Last hook from inside a subagent (start, stop, its tool calls). */
  lastSubagentTime: number;
  /** A pending turn end (TURN_SETTLE_MS), or null. */
  settle: ReturnType<typeof setTimeout> | null;
  /** When the current `waiting` began. */
  waitSince: number;
  /** A hook opened a wait and no main-turn hook has spoken since. Denying a
   *  permission prompt fires none before Claude Code's Interrupt hook, so an
   *  idle the listing then reports is the user's deny: `interrupted`. */
  waitUnheard: boolean;
  /** The mode the session's hooks last reported, or null before the first. */
  permissionMode: SessionPermissionMode | null;
  /** What the current wait is on, from a session whose hooks report each
   *  answer: permission prompts (openPermissionPrompt), a question's among
   *  them, as a question asks through one, and MCP elicitations
   *  (openElicitation), in the order asked, which is the order they show. No
   *  hook says a prompt was approved, so an entry can be a call that runs on.
   *  Only their own answers, their batch's end or the end of the turn or
   *  agent that asked lift the wait. Empty for a wait no such hooks follow (an
   *  older Claude Code), which the next tool start lifts. Read only while
   *  waiting; a new wait starts empty. */
  prompts: OpenPrompt[];
}

/** How long a turn's end waits before the task shows idle. A finished
 *  background subagent wakes Claude with its report 35–65 ms after its
 *  SubagentStop, and a queued report right after a Stop: without the wait,
 *  each would flash idle (a chime, a blue dot) between two busy spells. */
export const TURN_SETTLE_MS = 1000;

/** A listing reading taken this soon after a wait began may predate the
 *  prompt, so it doesn't end the wait. The listing reported a fresh
 *  permission prompt as waiting within ~2 s (live). */
export const WAIT_LISTING_GRACE_MS = 3_000;

/** The supervisor listing may end in-flight subagents (a missed
 *  SubagentStop) only once none has spoken for this long. */
export const SUBAGENT_QUIET_MS = 5 * 60_000;

/** Safety valve: busy/waiting with no hook and no output this long goes idle
 *  (a crash, a silent hook failure); long enough for a quiet test suite. */
const SAFETY_VALVE_MS = 5 * 60_000;
const SAFETY_VALVE_TICK_MS = 30_000;

function buildToolLabel(toolName: string, toolInput: Record<string, unknown> | undefined): string {
  if (!toolInput) return toolName;

  switch (toolName) {
    case 'Bash': {
      const cmd = toolInput.description || toolInput.command;
      if (typeof cmd === 'string') {
        return cmd.length > 60 ? cmd.slice(0, 57) + '...' : cmd;
      }
      return 'Running command';
    }
    case 'Edit':
    case 'Write':
    case 'Read': {
      const fp = toolInput.file_path;
      if (typeof fp === 'string') {
        const filename = fp.split('/').pop() ?? fp;
        const verb = toolName === 'Read' ? 'Reading' : toolName === 'Edit' ? 'Editing' : 'Writing';
        return `${verb} ${filename}`;
      }
      return toolName;
    }
    case 'Grep':
      return typeof toolInput.pattern === 'string'
        ? `Searching for "${toolInput.pattern}"`
        : 'Searching code';
    case 'Glob':
      return typeof toolInput.pattern === 'string'
        ? `Finding ${toolInput.pattern}`
        : 'Finding files';
    case 'Agent':
      return typeof toolInput.description === 'string' ? toolInput.description : 'Running agent';
    case 'WebFetch':
      return 'Fetching web content';
    case 'WebSearch':
      return typeof toolInput.query === 'string'
        ? `Searching "${toolInput.query}"`
        : 'Searching web';
    default:
      if (toolName.startsWith('mcp__')) {
        const parts = toolName.split('__');
        if (parts.length >= 3) return `${parts[1]}: ${parts.slice(2).join('__')}`;
      }
      return toolName;
  }
}

/** How long a tool's input summary may be. */
export const TOOL_INPUT_MAX = 200;

/**
 * What a tool call acts on, for an API reader deciding on a waiting task:
 * the command, path, URL or query it names, else its input as JSON; cut to
 * TOOL_INPUT_MAX. Undefined when it has no input.
 */
export function toolInputSummary(
  toolInput: Record<string, unknown> | undefined,
): string | undefined {
  if (!toolInput) return undefined;
  const named = ['command', 'file_path', 'notebook_path', 'url', 'pattern', 'query']
    .map((k) => toolInput[k])
    .find((v): v is string => typeof v === 'string' && v.length > 0);
  const text = named ?? JSON.stringify(toolInput);
  if (!text || text === '{}') return undefined;
  return text.length > TOOL_INPUT_MAX ? `${text.slice(0, TOOL_INPUT_MAX - 1)}…` : text;
}

function toolActivity(toolName: string, toolInput?: Record<string, unknown>): ToolActivity {
  const tool: ToolActivity = { toolName, label: buildToolLabel(toolName, toolInput) };
  const input = toolInputSummary(toolInput);
  if (input) tool.input = input;
  return tool;
}

/** What a task parked on its subagents is doing, for the tool label. */
function subagentsLabel(a: PtyActivity): ToolActivity | null {
  if (a.state !== 'busy' || a.mainTurn || a.subagents.size === 0) return null;
  const n = a.subagents.size;
  return { toolName: 'Agent', label: n === 1 ? '1 subagent running' : `${n} subagents running` };
}

/** Busy on subagents alone: Claude sits at its prompt. */
function isParked(a: PtyActivity): boolean {
  return a.state === 'busy' && !a.mainTurn && a.subagents.size > 0;
}

/** The main turn runs: waiting on the user, or busy with more than subagents. */
function inMainTurn(a: PtyActivity): boolean {
  return a.state === 'waiting' || (a.state === 'busy' && !isParked(a));
}

/**
 * The wait is on asks whose answers the session's hooks report (permission
 * prompts, questions, elicitations): the one place Dash tells a session with
 * those hooks from one without, whose wait the next tool start lifts as before.
 */
function heldByPrompts(a: PtyActivity): boolean {
  return a.state === 'waiting' && a.prompts.length > 0;
}

/** Whether a prompt asks for an answer (a question, an elicitation), not for leave to run a call. */
function asksForAnswer(p: OpenPrompt): boolean {
  return p.kind === 'elicitation' || p.call.toolName === 'AskUserQuestion';
}

/**
 * The prompt taken to be in front on screen, or undefined when none holds the
 * wait. They show in the order asked (live, 2.1.354), but one approved stays
 * listed while its call runs, as no hook says so. A question or an elicitation
 * can't be such a call, its answer having a hook, so it goes before them.
 */
function frontPrompt(a: PtyActivity): OpenPrompt | undefined {
  if (!heldByPrompts(a)) return undefined;
  return a.prompts.find(asksForAnswer) ?? a.prompts[0];
}

/**
 * The subagents' prompts still up once the main turn's was denied (live,
 * 2.1.354: the next one shows). One asked before the main turn's first prompt
 * was answered before it showed, so its entry is an approved call running on.
 */
function promptsAfterMainDeny(prompts: readonly OpenPrompt[]): OpenPrompt[] {
  const firstMain = prompts.findIndex((p) => promptAgent(p) === undefined);
  return prompts.slice(firstMain + 1).filter((p) => promptAgent(p) !== undefined);
}

/** What `activityEvents` carries, by event name. */
export interface ActivityEventMap {
  change: [all: Record<string, ActivityInfo>];
}

/**
 * Main-side listeners for activity changes (the control API's `tasks.wait`).
 * `'change'` carries the full `getAll()` map after every state change,
 * whether or not a renderer is attached.
 */
export const activityEvents = new EventEmitter<ActivityEventMap>();
// Every pending tasks.wait holds one listener.
activityEvents.setMaxListeners(0);

class ActivityMonitorImpl {
  private activities = new Map<string, PtyActivity>();
  private safetyValveTimer: ReturnType<typeof setInterval> | null = null;

  private fresh(pid: number): PtyActivity {
    const now = Date.now();
    return {
      pid,
      state: 'idle',
      lastPtyOutputTime: now,
      lastHookTime: now,
      lastSupervisorTime: 0,
      tool: null,
      error: null,
      compacting: false,
      detail: null,
      interrupted: false,
      mainTurn: false,
      turn: null,
      stoppedTurn: null,
      subagents: new Set(),
      lastSubagentTime: 0,
      settle: null,
      waitSince: 0,
      waitUnheard: false,
      permissionMode: null,
      prompts: [],
    };
  }

  register(ptyId: string, pid: number): void {
    this.activities.set(ptyId, this.fresh(pid));
    this.emitAll();
  }

  /**
   * Register only when unknown — keeps state across attach client restarts.
   * No hook has spoken for a fresh entry, so `lastHookTime` starts at 0 and
   * the first supervisor reading applies unconditionally.
   */
  ensure(ptyId: string): void {
    if (this.activities.has(ptyId)) return;
    const a = this.fresh(0);
    a.lastHookTime = 0;
    this.activities.set(ptyId, a);
    this.emitAll();
  }

  has(ptyId: string): boolean {
    return this.activities.has(ptyId);
  }

  /**
   * Fold a supervisor listing row into the task's activity (design doc §6.6).
   * Hooks win: a busy/idle reading is ignored while a hook spoke within the
   * poll interval. `waiting`, `error` and `stopped` always apply, as does
   * anything lifting `stopped`/`error`.
   */
  applySupervisor(ptyId: string, activity: SupervisorActivity, pollIntervalMs: number): void {
    let a = this.activities.get(ptyId);
    // A row the listing created is news to the renderer even when its state
    // matches the fresh default (`idle`): without an emit the sidebar shows no
    // dot — and no "Put to sleep" button — for that task until something changes.
    let created = false;
    if (!a) {
      a = this.fresh(0);
      a.lastHookTime = 0;
      this.activities.set(ptyId, a);
      created = true;
    }
    const now = Date.now();
    a.lastSupervisorTime = now;
    // No hook says a wait ended when the user approves the prompt (nothing
    // until the tool finishes), nor, before Claude Code's Interrupt hook,
    // when they deny it, so for a wait only its first moments keep the
    // listing out.
    const hooksFresh =
      a.state === 'waiting'
        ? now - a.waitSince < WAIT_LISTING_GRACE_MS
        : now - a.lastHookTime < pollIntervalMs;
    const hookDriven = a.state === 'busy' || a.state === 'idle' || a.state === 'waiting';
    const next = activity.state;
    if ((next === 'busy' || next === 'idle') && hooksFresh && hookDriven) return;
    // A StopFailure leaves the session at its prompt, which the listing reads
    // as idle; the error stands until the user's next turn clears it.
    const hookError = a.state === 'error' && a.error !== null && a.error.type !== 'supervisor';
    if ((next === 'busy' || next === 'idle') && hookError) return;
    // Hooks own a task's subagents: the listing's idle may end them only
    // once they've gone quiet (a SubagentStop we never got).
    if (next === 'idle' && a.subagents.size > 0 && now - a.lastSubagentTime < SUBAGENT_QUIET_MS)
      return;
    // The listing's `status` stays `busy` for hours after a turn ends, so for a
    // task whose hooks speak (lastHookTime set) it never promotes idle to busy.
    // It still drives listing-only tasks, and lifts an answered wait: approving
    // a permission prompt fires no hook until the tool finishes.
    if (next === 'busy' && (a.state === 'busy' || a.state === 'idle') && a.lastHookTime > 0) return;

    // A StopFailure's error says why; the listing's `failed` that follows it
    // carries no detail, so an error already shown stays.
    const nextError =
      next === 'error'
        ? a.state === 'error' && a.error
          ? a.error
          : (activity.error ?? a.error)
        : null;
    const nextDetail = activity.detail ?? null;
    const changed =
      created ||
      a.state !== next ||
      a.detail !== nextDetail ||
      (a.error?.type ?? null) !== (nextError?.type ?? null) ||
      (a.error?.message ?? null) !== (nextError?.message ?? null);
    if (!changed) return;
    this.cancelSettle(a);
    // A waiting reading can be a subagent's permission prompt: they run on.
    if (next !== 'busy' && next !== 'waiting') this.endWork(a);
    if (next === 'waiting' && a.state !== 'waiting') {
      a.waitSince = now;
      a.prompts = [];
    }
    a.state = next;
    a.error = nextError;
    a.detail = nextDetail;
    if (next !== 'idle') a.interrupted = false;
    if (next === 'idle' && a.waitUnheard) {
      // A false mark costs a chime; a missed deny, a false blue.
      console.log(`[ActivityMonitor] wait ended with no hook: denied, ptyId=${ptyId}`);
      a.interrupted = true;
    }
    if (next !== 'busy' && next !== 'waiting') a.waitUnheard = false;
    // A wait keeps the tool it waits on (the permission prompt's).
    if (next !== 'busy' && next !== 'waiting') a.tool = null;
    if (next === 'idle' || next === 'stopped') a.compacting = false;
    this.emitAll();
  }

  unregister(ptyId: string): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    this.cancelSettle(a);
    this.activities.delete(ptyId);
    this.emitAll();
  }

  /** Touched on every byte of the task's attach client. Used by the safety valve. */
  noteData(ptyId: string): void {
    const a = this.activities.get(ptyId);
    if (a) a.lastPtyOutputTime = Date.now();
  }

  /**
   * Idle now, subagents and all: the session ended, or Claude Code says it
   * has sat at the prompt with nothing in the background (idle_prompt). A
   * turn's own end goes through endTurn.
   */
  setIdle(ptyId: string): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    a.lastHookTime = Date.now();
    a.waitUnheard = false;
    this.cancelSettle(a);
    this.endWork(a);
    // Clears tool and compacting defensively even when already idle —
    // covers the edge case where PreCompact arrived but PostCompact didn't.
    const hadChange = a.state !== 'idle' || a.tool !== null || a.compacting;
    if (!hadChange) return;
    a.state = 'idle';
    a.tool = null;
    a.compacting = false;
    a.detail = null;
    this.emitAll();
  }

  /**
   * A turn starts (UserPromptSubmit). `selfStarted`: Claude Code started it
   * itself, with a background subagent's report; that doesn't undo an
   * interrupt the user made, so the end still counts as seen. `reported`: the
   * subagents whose end it reports. A subagent's prompt outlasts such a start.
   */
  setBusy(
    ptyId: string,
    {
      selfStarted = false,
      turn,
      reported = [],
    }: { selfStarted?: boolean; turn?: string; reported?: readonly string[] } = {},
  ): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    a.turn = turn ?? null;
    // A dialog takes the keyboard, so a prompt the person sent means none is
    // up: what is still listed was approved. (One sent through the session's
    // inbox can't be told from it.) A report comes with the main turn's calls
    // over, and is all a subagent stopped at its prompt fires.
    const left =
      selfStarted && heldByPrompts(a)
        ? a.prompts.filter((p) => {
            const agent = promptAgent(p);
            return agent !== undefined && !reported.includes(agent);
          })
        : [];
    if (this.waitOn(a, left)) {
      this.noteTurnRuns(a, selfStarted);
      this.emitAll();
    } else if (this.markBusy(a, { selfStarted })) this.emitAll();
  }

  /**
   * A prompt waits on the person. `tool`: the call it asks about (the
   * PermissionRequest's), kept so a reader can name what waits; without
   * one, the tool the turn last started is kept.
   */
  setWaitingForPermission(
    ptyId: string,
    tool?: { toolName: string; toolInput?: Record<string, unknown> },
  ): void {
    const a = this.activities.get(ptyId);
    if (a) this.openWait(a, tool && toolActivity(tool.toolName, tool.toolInput));
  }

  /**
   * A call asks permission (PermissionRequest): the task waits on it. With
   * `answersReported`, the session's hooks say when it is answered, so the
   * wait is the call's own; without, the next tool start lifts it.
   * `interruptsReported`: they also say when a deny ended the turn.
   */
  openPermissionPrompt(
    ptyId: string,
    call: HookToolCall,
    {
      answersReported,
      interruptsReported = false,
    }: { answersReported: boolean; interruptsReported?: boolean },
  ): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    const tool = toolActivity(call.toolName, call.toolInput);
    // A question has no tool start to say so.
    if (!call.agentId) a.mainTurn = true;
    this.openWait(
      a,
      tool,
      answersReported ? { kind: 'permission', call, tool, interruptsReported } : undefined,
    );
  }

  /**
   * An MCP server asks the person for input (Elicitation) inside one of its
   * calls. With `answersReported`, its result, whatever the person chose,
   * answers it (answerElicitation); without, it waits as any other prompt of
   * such a session, which the next tool start lifts.
   */
  openElicitation(
    ptyId: string,
    ask: HookElicitation,
    { answersReported }: { answersReported: boolean },
  ): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    // The elicitation runs inside its server's call, so that call's prompt,
    // if it had one, was approved: no hook says so at the approval (live,
    // 2.1.354), and the call's end comes only after the elicitation's. A job
    // on settings whose Elicitation hook doesn't report answers may still
    // hold that prompt. Known limit: an elicitation names its server, not
    // its call, so with two concurrent calls of one server (one prompted,
    // one allow-listed that elicits) the prompted call's entry goes early.
    const approved = heldByPrompts(a)
      ? a.prompts.find((p) => isServerCallPrompt(p, ask))
      : undefined;
    if (approved) a.prompts = a.prompts.filter((p) => p !== approved);
    if (!answersReported) {
      this.openWait(a, approved?.tool);
      return;
    }
    // The elicitation names no call: its label is the server's call's when
    // known, else the server.
    const tool =
      approved?.tool ??
      (a.tool && isServerTool(a.tool.toolName, ask.server)
        ? a.tool
        : { toolName: `mcp__${ask.server}`, label: ask.server });
    this.openWait(a, tool, { kind: 'elicitation', ask, tool });
  }

  /**
   * An elicitation was answered (ElicitationResult): its MCP call goes on,
   * unless another prompt of the wait is still up.
   */
  answerElicitation(ptyId: string, ask: HookElicitation): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    if (!heldByPrompts(a)) {
      this.resumeFromWait(ptyId);
      return;
    }
    this.noteHook(a, ask.agentId);
    const p = a.prompts.find((q) => answersElicitation(q, ask));
    if (p)
      this.answerPrompts(
        a,
        a.prompts.filter((q) => q !== p),
        // A subagent's call isn't what the main turn is on.
        ask.agentId ? null : p.tool,
      );
  }

  /**
   * A question was answered (AskUserQuestion's end). It asked through a
   * permission prompt when the session's hooks report answers, which its end
   * answers as any prompted call's does; else its end starts the work again.
   * The question's label goes either way.
   */
  answerQuestion(ptyId: string, call: HookToolCall): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    if (heldByPrompts(a)) {
      this.setToolEnd(ptyId, call);
      return;
    }
    const labelled = a.tool?.toolName === call.toolName;
    if (labelled) a.tool = null;
    if (this.markBusy(a, {}) || labelled) this.emitAll();
  }

  /**
   * The prompt a task waited on was answered and the work goes on (an MCP
   * elicitation's answer, as a notification tells it). `server`: the MCP
   * server the notification names, whose elicitations it ends; one naming
   * none leaves a wait still held by another ask. Only lifts `waiting`: an
   * answer arriving after the turn moved on changes nothing.
   */
  resumeFromWait(ptyId: string, server?: string): void {
    const a = this.activities.get(ptyId);
    if (!a || a.state !== 'waiting') return;
    a.lastHookTime = Date.now();
    if (!heldByPrompts(a)) {
      this.endWait(a, a.tool);
      return;
    }
    const ended = a.prompts.filter((p) => p.kind === 'elicitation' && p.ask.server === server);
    const last = ended[ended.length - 1];
    if (last)
      this.answerPrompts(
        a,
        a.prompts.filter((p) => !ended.includes(p)),
        last.tool,
      );
  }

  /**
   * Escape or Ctrl+C in the agent pane: Claude Code's interrupt (Escape also at
   * a permission prompt), which fires no Stop hook, and the listing's idle
   * lags a poll or two. So the keystroke is the signal, with a hook's
   * precedence for one poll interval; the idle it leaves is `interrupted`.
   */
  setInterrupted(ptyId: string, key: 'escape' | 'ctrl-c' = 'escape'): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    // Ctrl+C leaves a permission prompt up (live, 2.1.332).
    if (a.state === 'waiting' && key === 'ctrl-c') return;
    const first = frontPrompt(a);
    // Escape cancels an elicitation and its turn goes on; the ElicitationResult
    // 60-70 ms later answers it (live, 2.1.354).
    if (first?.kind === 'elicitation') return;
    if (first?.kind === 'permission' && first.interruptsReported) {
      // Escape at a subagent's prompt denies that call alone and leaves the
      // main turn running (live, 2.1.354). Asked first, it is either the one
      // this key denied or one approved earlier: up no longer, both ways.
      if (first.call.agentId) {
        this.answerPrompts(
          a,
          a.prompts.filter((p) => p !== first),
        );
        return;
      }
      // The main turn's may be approved and running, with a subagent's in
      // front: only the Interrupt that follows a main deny tells the two apart.
      if (a.prompts.some((p) => promptAgent(p) !== undefined)) return;
    }
    if (isParked(a) && key === 'ctrl-c') {
      // Ctrl+C at the prompt stops the background agents, and no
      // SubagentStop follows (live, 2.1.332).
      a.subagents.clear();
    } else if (!inMainTurn(a)) {
      return;
    }
    // With a subagent's prompt asked first, the key isn't known to have denied
    // the main turn's: the subagent's call may be approved and running.
    const denied = first !== undefined && promptAgent(first) === undefined;
    this.endTurnOnInterrupt(a, { byUser: true, denied });
  }

  /**
   * An interrupt ended the main turn (Interrupt): Esc, a denied permission
   * prompt, a rewind, or a stop another session or the system sent. No Stop
   * follows. `byUser`: a person stopped it, so the idle it leaves is seen.
   * `denied`: it was a permission prompt's deny.
   */
  interruptTurn(
    ptyId: string,
    { turn, ...end }: { byUser: boolean; denied: boolean; turn?: string },
  ): void {
    const a = this.activities.get(ptyId);
    // The Esc watch may have ended the turn already.
    if (!a || !inMainTurn(a)) return;
    // Claude Code doesn't wait for the Interrupt hook, so the next prompt's
    // hook can land first (live, 2.1.354): that turn runs on.
    if (turn && a.turn && turn !== a.turn) return;
    // Esc as a turn ends can fire its Stop and then this (live, 2.1.354: 20 ms
    // apart): it finished. A turn that a hook carried on after its Stop runs.
    if (turn && !a.mainTurn && turn === a.stoppedTurn) return;
    this.endTurnOnInterrupt(a, end);
  }

  /**
   * The main agent finished responding (Stop). `running`: the subagents Claude
   * Code still lists, the truth when present; with any the task stays busy,
   * else it settles idle. `turn`: the one a Stop names; a session's reset names
   * none, as its turn may run on (a compaction mid-turn). True when nothing
   * runs on.
   */
  endTurn(ptyId: string, running?: readonly string[], turn?: string): boolean {
    const a = this.activities.get(ptyId);
    if (!a) return false;
    a.lastHookTime = Date.now();
    a.waitUnheard = false;
    const cleared = a.tool !== null || a.compacting;
    a.mainTurn = false;
    a.stoppedTurn = turn ?? null;
    a.turn = null;
    a.tool = null;
    a.compacting = false;
    const held = heldByPrompts(a);
    if (running) {
      a.subagents = new Set(running);
      a.prompts = a.prompts.filter((p) => {
        const agent = promptAgent(p);
        return agent === undefined || running.includes(agent);
      });
    }
    if (a.subagents.size > 0) {
      this.cancelSettle(a);
      const answered = held && a.prompts.length === 0;
      // Any other wait outliving the main turn is a subagent's prompt.
      if ((a.state !== 'busy' && a.state !== 'waiting') || answered) {
        a.state = 'busy';
        a.detail = null;
      }
      this.emitAll();
      return false;
    }
    if (cleared) this.emitAll();
    this.settleIdle(ptyId, a);
    return true;
  }

  /** A background (or foreground) subagent started or resumed. */
  subagentStart(ptyId: string, agentId: string): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    const now = Date.now();
    a.lastHookTime = now;
    a.lastSubagentTime = now;
    this.cancelSettle(a);
    a.subagents.add(agentId);
    if (a.state !== 'idle') return;
    a.state = 'busy';
    a.detail = null;
    this.emitAll();
  }

  /**
   * A subagent finished. `running`: the list its SubagentStop carries, which
   * still names the stopping agent itself; the rest is the truth. The last
   * one out ends the work unless the main turn is running.
   */
  subagentStop(ptyId: string, agentId: string, running?: readonly string[]): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    const now = Date.now();
    a.lastHookTime = now;
    a.lastSubagentTime = now;
    if (running) a.subagents = new Set(running.filter((id) => id !== agentId));
    else a.subagents.delete(agentId);
    this.emitAll();
    if (a.subagents.size === 0 && !a.mainTurn && a.state === 'busy') this.settleIdle(ptyId, a);
  }

  /** Any other hook from inside a subagent: it is alive. */
  noteSubagentHook(ptyId: string): void {
    const a = this.activities.get(ptyId);
    if (a) a.lastSubagentTime = Date.now();
  }

  setToolStart(ptyId: string, toolName: string, toolInput?: Record<string, unknown>): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    a.lastHookTime = Date.now();
    this.cancelSettle(a);
    a.mainTurn = true;
    // Another call of the batch starts while a prompt is up (live, 2.1.353:
    // ~90 ms after the PermissionRequest): the prompt still waits.
    if (heldByPrompts(a)) return;
    a.waitUnheard = false;
    a.tool = toolActivity(toolName, toolInput);
    if (a.state !== 'busy') {
      a.state = 'busy';
      a.error = null;
      a.detail = null;
    }
    this.emitAll();
  }

  /**
   * A call ended, done or failed (PostToolUse, PostToolUseFailure). While
   * prompts hold the wait, only a prompted call's own end counts: it was
   * approved and ran. Another call's end (a parallel one, live) leaves the
   * wait and its label.
   */
  setToolEnd(ptyId: string, call: HookToolCall): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    this.noteHook(a, call.agentId);
    if (heldByPrompts(a)) {
      // An MCP call's end also ends its server's elicitations, should their
      // results have gone missing.
      const p = a.prompts.find((q) => endsPrompt(q, call));
      const ended = a.prompts.filter((q) => q === p || isCallElicitation(q, call));
      if (ended.length > 0)
        this.answerPrompts(
          a,
          a.prompts.filter((q) => !ended.includes(q)),
        );
      return;
    }
    if (call.agentId) return;
    a.waitUnheard = false;
    a.tool = null;
    this.emitAll();
  }

  /**
   * Every call of a batch resolved (PostToolBatch), the main turn's or the
   * subagent `agentId`'s: none of that batch's prompts is up any more, as
   * after a deny with feedback, which fires nothing else.
   */
  endToolBatch(ptyId: string, agentId?: string): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    this.noteHook(a, agentId);
    if (!heldByPrompts(a)) return;
    const left = a.prompts.filter((p) => promptAgent(p) !== agentId);
    if (left.length < a.prompts.length) this.answerPrompts(a, left);
  }

  /** The turn ended on an API error (StopFailure). */
  setError(ptyId: string, error: ActivityError): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    a.lastHookTime = Date.now();
    a.waitUnheard = false;
    this.cancelSettle(a);
    this.endWork(a);
    a.state = 'error';
    a.tool = null;
    a.error = error;
    a.interrupted = false;
    this.emitAll();
  }

  /**
   * The cause of a StopFailure is over (the usage limit reset): a task still
   * red with an error of `type` goes back to idle, as it sits at its prompt.
   * A task that moved on since is left alone.
   */
  clearError(ptyId: string, type: ActivityError['type']): void {
    const a = this.activities.get(ptyId);
    if (!a || a.state !== 'error' || a.error?.type !== type) return;
    a.state = 'idle';
    a.error = null;
    a.detail = null;
    this.emitAll();
  }

  /**
   * The permission mode a hook reported (every hook carries it, so Shift+Tab
   * reaches Dash on the next one). Not a state change: the valve's clock stays.
   */
  notePermissionMode(ptyId: string, mode: SessionPermissionMode): void {
    const a = this.activities.get(ptyId);
    if (!a || a.permissionMode === mode) return;
    a.permissionMode = mode;
    this.emitAll();
  }

  /** Forget the reported mode: the session is being replaced, and the next
   *  one reports its own at SessionStart. */
  clearPermissionMode(ptyId: string): void {
    const a = this.activities.get(ptyId);
    if (!a?.permissionMode) return;
    a.permissionMode = null;
    this.emitAll();
  }

  setCompacting(ptyId: string, compacting: boolean): void {
    const a = this.activities.get(ptyId);
    if (!a) return;
    a.lastHookTime = Date.now();
    a.compacting = compacting;
    if (compacting) a.tool = null;
    this.emitAll();
  }

  start(): void {
    if (this.safetyValveTimer) return;
    this.safetyValveTimer = setInterval(() => this.tickSafetyValve(), SAFETY_VALVE_TICK_MS);
  }

  stop(): void {
    if (this.safetyValveTimer) {
      clearInterval(this.safetyValveTimer);
      this.safetyValveTimer = null;
    }
  }

  getAll(): Record<string, ActivityInfo> {
    const result: Record<string, ActivityInfo> = {};
    for (const [id, a] of this.activities) {
      const info: ActivityInfo = { state: a.state };
      const tool = frontPrompt(a)?.tool ?? a.tool ?? subagentsLabel(a);
      if (tool) info.tool = tool;
      if (a.error) info.error = a.error;
      if (a.compacting) info.compacting = true;
      if (a.detail) info.detail = a.detail;
      if (a.interrupted && a.state === 'idle') info.interrupted = true;
      if (a.permissionMode) info.permissionMode = a.permissionMode;
      result[id] = info;
    }
    return result;
  }

  /** Whether the main agent's own turn runs, also while a prompt holds the task waiting. */
  isTurnRunning(ptyId: string): boolean {
    return this.activities.get(ptyId)?.mainTurn ?? false;
  }

  /** When each session last spoke and since when it waits (the control API's task view). */
  getTiming(): Record<string, ActivityTiming> {
    const result: Record<string, ActivityTiming> = {};
    for (const [id, a] of this.activities) {
      result[id] = {
        lastActiveAt: a.lastHookTime > 0 ? a.lastHookTime : null,
        waitingSince: a.state === 'waiting' && a.waitSince > 0 ? a.waitSince : null,
      };
    }
    return result;
  }

  private tickSafetyValve(): void {
    const now = Date.now();
    let changed = false;
    for (const [id, a] of this.activities) {
      if (a.state !== 'busy' && a.state !== 'waiting') continue;
      const silentSince = now - Math.max(a.lastHookTime, a.lastPtyOutputTime, a.lastSupervisorTime);
      if (silentSince > SAFETY_VALVE_MS) {
        console.warn(
          `[ActivityMonitor] safety valve forced idle ptyId=${id} prevState=${a.state} silentMs=${silentSince}`,
        );
        this.cancelSettle(a);
        this.endWork(a);
        a.state = 'idle';
        a.tool = null;
        a.compacting = false;
        changed = true;
      }
    }
    if (changed) this.emitAll();
  }

  /** A hook spoke, from the main turn or from the subagent `agentId`. */
  private noteHook(a: PtyActivity, agentId: string | undefined): void {
    if (agentId) a.lastSubagentTime = Date.now();
    else a.lastHookTime = Date.now();
  }

  /**
   * Some of the wait's prompts were answered: `left` still wait; with none
   * left the work goes on, labelled `next` (a call that runs on after its
   * answer, or none).
   */
  private answerPrompts(
    a: PtyActivity,
    left: OpenPrompt[],
    next: ToolActivity | null = null,
  ): void {
    if (this.waitOn(a, left)) this.emitAll();
    else this.endWait(a, next);
  }

  /** The wait goes on with `left`; false when none is left. */
  private waitOn(a: PtyActivity, left: OpenPrompt[]): boolean {
    a.prompts = left;
    const front = frontPrompt(a);
    if (!front) return false;
    // Should the listing lift the wait, its call is the one that runs on.
    a.tool = front.tool;
    return true;
  }

  /** The turn runs (setBusy's effect); true when the state changed. */
  private markBusy(a: PtyActivity, { selfStarted = false }: { selfStarted?: boolean }): boolean {
    this.noteTurnRuns(a, selfStarted);
    if (a.state === 'busy') return false;
    a.state = 'busy';
    a.error = null;
    a.detail = null;
    return true;
  }

  /** The main turn runs, whether or not a prompt still holds the task waiting. */
  private noteTurnRuns(a: PtyActivity, selfStarted: boolean): void {
    a.lastHookTime = Date.now();
    a.waitUnheard = false;
    this.cancelSettle(a);
    a.mainTurn = true;
    if (!selfStarted) a.interrupted = false;
  }

  /** A wait opens, or goes on labelled `tool` when one is given; `prompt` holds it. */
  private openWait(a: PtyActivity, tool: ToolActivity | undefined, prompt?: OpenPrompt): void {
    a.lastHookTime = Date.now();
    this.cancelSettle(a);
    if (tool) a.tool = tool;
    if (a.state === 'waiting') {
      if (prompt) a.prompts.push(prompt);
      if (tool) this.emitAll();
      return;
    }
    a.waitSince = a.lastHookTime;
    a.waitUnheard = true;
    a.prompts = prompt ? [prompt] : [];
    a.state = 'waiting';
    a.detail = null;
    a.interrupted = false;
    this.emitAll();
  }

  /** The wait is over and the work goes on, labelled `tool`. */
  private endWait(a: PtyActivity, tool: ToolActivity | null): void {
    a.waitUnheard = false;
    this.cancelSettle(a);
    a.state = 'busy';
    a.tool = tool;
    a.detail = null;
    this.emitAll();
  }

  /** The main turn ended on an interrupt. Background subagents run on (live:
   *  neither Esc nor Ctrl+C mid-turn stops them), so they keep the task busy,
   *  and a prompt of theirs that a deny leaves up keeps it waiting. */
  private endTurnOnInterrupt(
    a: PtyActivity,
    { byUser, denied }: { byUser: boolean; denied: boolean },
  ): void {
    a.mainTurn = false;
    a.turn = null;
    a.lastHookTime = Date.now();
    a.waitUnheard = false;
    this.cancelSettle(a);
    a.compacting = false;
    a.interrupted = byUser;
    // Any other interrupt keeps none: Esc in front of a prompt answers it, so
    // one that stopped the turn is taken to have had no prompt in front (an
    // inference, not seen live).
    const left = denied && heldByPrompts(a) ? promptsAfterMainDeny(a.prompts) : [];
    if (!this.waitOn(a, left)) {
      a.state = a.subagents.size > 0 ? 'busy' : 'idle';
      a.tool = null;
      a.detail = null;
    }
    this.emitAll();
  }

  /** Nothing runs any more: no main turn, no subagents. */
  private endWork(a: PtyActivity): void {
    a.mainTurn = false;
    a.turn = null;
    a.subagents.clear();
  }

  /** Go idle after TURN_SETTLE_MS if nothing starts meanwhile. */
  private settleIdle(ptyId: string, a: PtyActivity): void {
    if (a.settle) return;
    a.settle = setTimeout(() => {
      a.settle = null;
      if (this.activities.get(ptyId) !== a) return;
      if (a.mainTurn || a.subagents.size > 0) return;
      if (a.state !== 'busy' && a.state !== 'waiting') return;
      a.state = 'idle';
      a.tool = null;
      a.compacting = false;
      a.detail = null;
      this.emitAll();
    }, TURN_SETTLE_MS);
  }

  private cancelSettle(a: PtyActivity): void {
    if (!a.settle) return;
    clearTimeout(a.settle);
    a.settle = null;
  }

  private emitAll(): void {
    const all = this.getAll();
    broadcast('pty:activity', all);
    activityEvents.emit('change', all);
  }
}

export const activityMonitor = new ActivityMonitorImpl();
