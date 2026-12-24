import type { TaskRemoteControl } from '@main/db';
import type { RemoteControlEvent } from '@main/claudeContract/remoteControlLog';

/** How long a job has to connect after it starts: it takes a few seconds, more under load. */
const CONNECT_MS = 60_000;
/** The state file and the transcript are written one after the other: how long to wait for the second. */
const EXPLAIN_MS = 5_000;

export interface RemoteControlFacts {
  /** What the task's row holds (schema.tasks). */
  choice: TaskRemoteControl | null;
  /** The link the job's state names. */
  url: string | null;
  /** What this process's transcript last says. */
  event: RemoteControlEvent | null;
  /** Dash saw this process linked. */
  wasLinked: boolean;
  /** The person's Claude Code turns it on for every session. */
  byDefault: boolean;
  /** How long this process has had the session. */
  runningMs: number;
  /** How long this has been `unexplained`. */
  unexplainedMs: number;
}

/** What the person is told: a reason, no link after a start, no reason, or on again unasked. */
export type RemoteControlNews =
  | { kind: 'lost'; reason: string }
  | { kind: 'missed' }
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
 * reopened unasked. Each loss is told once: 'lost' is wanted and told.
 */
export function judgeRemoteControl(facts: RemoteControlFacts): RemoteControlVerdict {
  const { choice, url, event } = facts;
  // A dead link stays in the state: Claude Code keeps it to reconnect to.
  const ended = event?.kind === 'disconnected' || event?.kind === 'lost';
  if (url && !ended) return linked(facts, url);
  if (event?.kind === 'disconnected') {
    // A link beside it: turned on again, and the transcript a moment behind.
    const behind = url ? unexplained(facts, null) : null;
    return { link: null, ...behind, ...(choice !== 'off' && { choice: 'off' as const }) };
  }
  if (choice !== 'on' && choice !== 'lost') return { link: null };
  if (event?.kind === 'lost') {
    if (choice === 'lost') return { link: null };
    return { link: null, choice: 'lost', news: { kind: 'lost', reason: event.reason } };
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

function linked(facts: RemoteControlFacts, url: string): RemoteControlVerdict {
  const { choice, event } = facts;
  const asked = event?.kind === 'connected' && event.asked;
  if (choice === 'on') return { link: url };
  if (choice === 'lost' || asked) return { link: url, choice: 'on' };
  if (choice === null) return { link: url, choice: facts.byDefault ? 'default' : 'on' };
  if (choice === 'default') return { link: url };
  // Off, and linked: Claude Code reconnects a session it had linked as it starts.
  return unexplained(facts, url) ?? { link: url, unexplained: true, news: { kind: 'returned' } };
}

/** Wait for the transcript to say why; null once it had its time. */
function unexplained(facts: RemoteControlFacts, link: string | null): RemoteControlVerdict | null {
  if (facts.unexplainedMs >= EXPLAIN_MS) return null;
  return { link, unexplained: true, recheckMs: EXPLAIN_MS - facts.unexplainedMs };
}
