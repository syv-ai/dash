/**
 * What a task owns of the machine's processes: its session's subtree, cut at every other
 * session and at Claude Code's own supervisor and pty hosts, wherever they hang. A
 * `claude attach` under a task can start the supervisor as its child, and every session
 * started since then sits under that task's.
 */
import { claudeProcessKind, claudeSubcommand } from '@main/claudeContract/processCommands';
import { driftValue } from '@main/claudeContract/types';
import { childIndex, descend } from './treeWalk';

export interface OwnershipFacts {
  /** Every pid Claude Code lists for a running session: this Dash's tasks', another Dash's, the person's own. */
  sessionPids: ReadonlySet<number>;
  /** This Dash's main process. */
  dashPid: number;
}

export type OwnershipDoubt =
  /** The pid was given to another program, or Claude Code's binary reads differently. */
  | { why: 'session-not-claude' }
  /** A process around the session doesn't read as Claude Code names it, so the cuts by name
   *  can't be trusted. `value` is its subcommand. */
  | {
      why: 'unknown-shape';
      at: 'session' | 'session-parent' | 'pty-host-parent';
      value?: string;
    };

export interface TaskOwned {
  /** What the session started and still holds, cuts applied; the session itself is not in it. */
  pids: ReadonlySet<number>;
  /** The session's direct children among `pids`: one per thing it started. */
  tops: readonly number[];
  /** The top this Dash runs under: counted, never signalled. */
  dashTop: number | null;
  /** Why none of it may be signalled; null when it may. */
  doubt: OwnershipDoubt | null;
}

export interface ProcessOwnership {
  /** What runs under `rootPid`, without it, cuts applied. */
  below(rootPid: number): ReadonlySet<number>;
  /** What the task with this session owns; nothing for a session that isn't in the listing. */
  task(sessionPid: number): TaskOwned;
}

interface Row {
  pid: number;
  ppid: number;
  command?: string;
}

const NOTHING: Omit<TaskOwned, 'doubt'> = { pids: new Set(), tops: [], dashTop: null };

export function processOwnership(
  rows: readonly Row[],
  { sessionPids, dashPid }: OwnershipFacts,
): ProcessOwnership {
  const children = childIndex(rows);
  const byPid = new Map(rows.map((r) => [r.pid, r]));

  const isCut = (pid: number): boolean => {
    if (sessionPids.has(pid)) return true;
    const kind = claudeProcessKind(byPid.get(pid)?.command);
    return kind === 'supervisor' || kind === 'pty-host' || kind === 'session';
  };
  const below = (rootPid: number): ReadonlySet<number> =>
    descend(children, children.get(rootPid) ?? [], (pid) => pid === rootPid || isCut(pid));

  const unknownShape = (
    at: 'session' | 'session-parent' | 'pty-host-parent',
    command: string | undefined,
  ): OwnershipDoubt => {
    const value = driftValue(claudeSubcommand(command));
    return { why: 'unknown-shape', at, ...(value !== undefined && { value }) };
  };

  /** A pty host under a Claude Code process that isn't the supervisor: it may be one, renamed. */
  let hostDoubt: OwnershipDoubt | null | undefined;
  const ptyHostDoubt = (): OwnershipDoubt | null => {
    if (hostDoubt !== undefined) return hostDoubt;
    hostDoubt = null;
    for (const row of rows) {
      if (claudeProcessKind(row.command) !== 'pty-host') continue;
      const parent = byPid.get(row.ppid)?.command;
      const kind = claudeProcessKind(parent);
      if (kind === null || kind === 'supervisor') continue;
      hostDoubt = unknownShape('pty-host-parent', parent);
      break;
    }
    return hostDoubt;
  };

  const doubtOf = (session: Row): OwnershipDoubt | null => {
    const kind = claudeProcessKind(session.command);
    if (kind === null) return { why: 'session-not-claude' };
    if (kind !== 'session') return unknownShape('session', session.command);
    const parent = byPid.get(session.ppid)?.command;
    if (claudeProcessKind(parent) !== 'pty-host') return unknownShape('session-parent', parent);
    return ptyHostDoubt();
  };

  /** The session's direct child above this Dash, by parent alone: a cut between the two
   *  doesn't make what this Dash hangs from safe to end. */
  const topAboveDash = (sessionPid: number): number | null => {
    const seen = new Set<number>();
    for (let pid = dashPid; !seen.has(pid); ) {
      seen.add(pid);
      const parent = byPid.get(pid)?.ppid;
      if (parent === undefined) return null;
      if (parent === sessionPid) return pid;
      pid = parent;
    }
    return null;
  };

  return {
    below,
    task(sessionPid) {
      const session = byPid.get(sessionPid);
      if (!session) return { ...NOTHING, doubt: null };
      const doubt = doubtOf(session);
      if (doubt?.why === 'session-not-claude') return { ...NOTHING, doubt };
      const pids = below(sessionPid);
      const tops = (children.get(sessionPid) ?? []).filter((pid) => pids.has(pid));
      const above = topAboveDash(sessionPid);
      return { pids, tops, dashTop: above !== null && pids.has(above) ? above : null, doubt };
    },
  };
}
