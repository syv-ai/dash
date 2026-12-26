import { DEFAULT_ACCOUNT_ID } from './accounts';
import { jobKey, type JobRef } from './supervisor';

/**
 * PTY ids, the one place either process builds or reads one. A task's agent
 * PTY is the task id itself; every other kind leads with its name:
 * `shell:<taskId>[:<tab>]`, `service:<taskId>:<slug>[:logs]`
 * `session:<jobId>[:<account>]` (an attach client for a session that belongs to no task, in the default account without one)
 * `scaffold:<sessionId>` (a New Project generator) and `signIn:<account>`
 * (Claude Code's sign-in for an account). Task ids, slugs,
 * tabs, job ids and account ids hold no colon.
 */
export type PtyId =
  | { kind: 'agent'; taskId: string }
  | { kind: 'shell'; taskId: string; tab?: string }
  | { kind: 'service'; taskId: string; slug: string; logs: boolean }
  | ({ kind: 'session' } & JobRef)
  | { kind: 'scaffold'; sessionId: string }
  | { kind: 'signIn'; accountId: string };

/** A task's drawer shell: the first is `shell:<taskId>`, a tab added beside it `shell:<taskId>:<tab>`. */
export const shellPtyId = (taskId: string, tab?: string): string =>
  tab === undefined ? `shell:${taskId}` : `shell:${taskId}:${tab}`;

/** A task's service run, or the tail of its logs. */
export const servicePtyId = (taskId: string, slug: string, logs = false): string =>
  `service:${taskId}:${slug}${logs ? ':logs' : ''}`;

/** The attach client for a supervisor session that belongs to no task. */
export const sessionPtyId = (job: JobRef): string => `session:${jobKey(job)}`;

/** A New Project generator's terminal, for the wizard session that runs it. */
export const scaffoldPtyId = (sessionId: string): string => `scaffold:${sessionId}`;

/** Claude Code's sign-in for an account, in Settings. */
export const signInPtyId = (accountId: string): string => `signIn:${accountId}`;

/** What a PTY id names; an id with no kind in front is a task's agent. */
export function parsePtyId(id: string): PtyId {
  const colon = id.indexOf(':');
  if (colon < 0) return { kind: 'agent', taskId: id };
  const [head, a = '', b = '', c] = id.split(':');
  switch (head) {
    case 'shell':
      return b ? { kind: 'shell', taskId: a, tab: b } : { kind: 'shell', taskId: a };
    case 'service':
      return { kind: 'service', taskId: a, slug: b, logs: c === 'logs' };
    case 'session':
      return { kind: 'session', jobId: a, home: b || DEFAULT_ACCOUNT_ID };
    case 'scaffold':
      return { kind: 'scaffold', sessionId: id.slice(colon + 1) };
    case 'signIn':
      return { kind: 'signIn', accountId: id.slice(colon + 1) };
    default:
      return { kind: 'agent', taskId: id };
  }
}

/** The task a PTY belongs to; null for a session, a generator or a sign-in, which belong to none. */
export function ptyTaskId(id: string): string | null {
  const parsed = parsePtyId(id);
  return 'taskId' in parsed ? parsed.taskId : null;
}
