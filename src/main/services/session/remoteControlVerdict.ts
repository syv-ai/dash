import type { TaskRemoteControl } from '@main/db';
import type { RemoteControlEvent } from '@main/claudeContract/remoteControlLog';

/** How long a job has to connect after it starts: it takes a few seconds, more under load. */
export const CONNECT_MS = 60_000;
/** The state file and the transcript are written one after the other: how long to wait for the second. */
const EXPLAIN_MS = 5_000;

export interface RemoteControlFacts {
  /** What the task's row holds (schema.tasks). */
  choice: TaskRemoteControl | null;
  /** The link the job's state names. */
  url: string | null;
  /** What the process that runs now last said in its transcript. */
  event: RemoteControlEvent | null;
  /** This process was linked: Dash saw it, or its transcript says so. */
  wasLinked: boolean;
  /** The state named no link while this process ran: one it names since is this process's. */
  isOwnLink: boolean;
  /** The person's Claude Code turns it on for every session. */
  byDefault: boolean;
  /** How long this process has had the session. */
  runningMs: number;
  /** How long this has been `unexplained`. */
  unexplainedMs: number;
}

/** What the person is told: a link that went, a process that never got one (and why, if it
 *  said), a link that went with no reason, or on again unasked. */
export type RemoteControlNews =
  | { kind: 'lost'; reason: string }
  | { kind: 'missed'; reason?: string }
  | { kind: 'gone' }
  | { kind: 'returned' };

export interface RemoteControlVerdict {
  /** The link, when it is live. */
  link: string | null;
  /** What the task's row should hold from now on, when that changes. */
  choice?: TaskRemoteControl;
  news?: RemoteControlNews;
  /** The state says one thing and the transcript doesn't say why yet. */
  unexplained?: true;
  /** The job may still connect by itself. */
  connecting?: true;
  /** Look again after this long. */
  recheckMs?: number;
}

/**
 * What a running job's link and transcript say. Off is stored only when the
 * person turned it off, or when nothing says why it went: access isn't
 * reopened unasked. Each loss is told once: 'lost' is wanted and told. Back to
 * 'on' from either takes this process's own word that it connected.
 */
export function judgeRemoteControl(facts: RemoteControlFacts): RemoteControlVerdict {
  const { choice, url, event } = facts;
  // A dead link stays in the state: Claude Code keeps it to reconnect to.
  const ended = event?.kind === 'disconnected' || event?.kind === 'lost';
  if (url && !ended) return named(facts, url);
  if (event?.kind === 'disconnected') {
    // A link beside it: turned on again, and the transcript a moment behind.
    const behind = url ? unexplained(facts, null) : null;
    return { link: null, ...behind, ...(choice !== 'off' && { choice: 'off' as const }) };
  }
  if (choice !== 'on' && choice !== 'lost') return { link: null };
  if (event?.kind === 'lost') {
    if (choice === 'lost') return { link: null };
    const kind = facts.wasLinked ? 'lost' : 'missed';
    return { link: null, choice: 'lost', news: { kind, reason: event.reason } };
  }
  if (facts.wasLinked || event?.kind === 'connected') {
    return unexplained(facts, null) ?? { link: null, choice: 'off', news: { kind: 'gone' } };
  }
  if (facts.runningMs < CONNECT_MS) {
    return { link: null, connecting: true, recheckMs: CONNECT_MS - facts.runningMs };
  }
  if (choice === 'lost') return { link: null };
  return { link: null, choice: 'lost', news: { kind: 'missed' } };
}

/** How a task that was started with remote control on has it now; null while that can still change. */
export function restoredAs(
  { choice }: RemoteControlFacts,
  { link, choice: next = choice ?? undefined, news, recheckMs }: RemoteControlVerdict,
): 'reconnected' | 'off_by_person' | 'lost' | null {
  if (link) return 'reconnected';
  if (recheckMs !== undefined) return null;
  // Off with news is a link that went with no word why, not the person's doing.
  return next === 'off' && !news ? 'off_by_person' : 'lost';
}

/**
 * A link the state names and nothing ended. It can be an earlier process's, dead
 * by now, so it counts once this one says it connected, which not every process
 * does (seen live, 2.1.358), or is seen to have put it there. One that failed to says
 * so within its first minute: after that, silence is a link that was up before
 * Dash read along. Not for a link that was lost already.
 */
function named(facts: RemoteControlFacts, url: string): RemoteControlVerdict {
  const { choice, runningMs } = facts;
  if (facts.event || facts.isOwnLink) return linked(facts, url);
  if (runningMs >= CONNECT_MS) return choice === 'lost' ? { link: null } : linked(facts, url);
  return {
    link: null,
    ...(choice === null && { choice: firstChoice(facts) }),
    ...(choice !== 'off' && { connecting: true as const }),
    recheckMs: Math.min(EXPLAIN_MS, CONNECT_MS - runningMs),
  };
}

/** A task's first link: the person's doing, unless they have it on everywhere. */
function firstChoice(facts: RemoteControlFacts): TaskRemoteControl {
  return facts.byDefault ? 'default' : 'on';
}

function linked(facts: RemoteControlFacts, url: string): RemoteControlVerdict {
  const { choice, event } = facts;
  const asked = event?.kind === 'connected' && event.asked;
  if (choice === 'on') return { link: url };
  if (choice === 'lost' || asked) return { link: url, choice: 'on' };
  if (choice === null) return { link: url, choice: firstChoice(facts) };
  if (choice === 'default') return { link: url };
  // Off, and linked: Claude Code reconnects a session it had linked as it starts.
  return unexplained(facts, url) ?? { link: url, unexplained: true, news: { kind: 'returned' } };
}

/** Wait for the transcript to say why; null once it had its time. */
function unexplained(facts: RemoteControlFacts, link: string | null): RemoteControlVerdict | null {
  if (facts.unexplainedMs >= EXPLAIN_MS) return null;
  return { link, unexplained: true, recheckMs: EXPLAIN_MS - facts.unexplainedMs };
}
