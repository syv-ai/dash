/**
 * PTY ids, the one place either process builds or reads one. A task's agent
 * PTY is the task id itself; every other kind leads with its name:
 * `shell:<taskId>[:<tab>]`, `service:<taskId>:<slug>[:logs]`,
 * `tui:<featureId>:<taskId>` and `session:<jobId>` (an attach client for a
 * session that belongs to no task). Task ids, slugs and tabs hold no colon.
 */
export type PtyId =
  | { kind: 'agent'; taskId: string }
  | { kind: 'shell'; taskId: string; tab?: string }
  | { kind: 'service'; taskId: string; slug: string; logs: boolean }
  | { kind: 'tui'; featureId: string; taskId: string }
  | { kind: 'session'; jobId: string };

/** A task's drawer shell: the first is `shell:<taskId>`, a tab added beside it `shell:<taskId>:<tab>`. */
export const shellPtyId = (taskId: string, tab?: string): string =>
  tab === undefined ? `shell:${taskId}` : `shell:${taskId}:${tab}`;

/** A task's service run, or the tail of its logs. */
export const servicePtyId = (taskId: string, slug: string, logs = false): string =>
  `service:${taskId}:${slug}${logs ? ':logs' : ''}`;

/** A feature's side-car TUI for a task. */
export const tuiPtyId = (featureId: string, taskId: string): string => `tui:${featureId}:${taskId}`;

/** The attach client for a supervisor session that belongs to no task. */
export const sessionPtyId = (jobId: string): string => `session:${jobId}`;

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
    case 'tui':
      return { kind: 'tui', featureId: a, taskId: b };
    case 'session':
      return { kind: 'session', jobId: id.slice(colon + 1) };
    default:
      return { kind: 'agent', taskId: id };
  }
}

/** The task a PTY belongs to; null for a session that belongs to no task. */
export function ptyTaskId(id: string): string | null {
  const parsed = parsePtyId(id);
  return parsed.kind === 'session' ? null : parsed.taskId;
}
