/**
 * What a task owns of the machine's processes: its session's subtree, cut at every other
 * background session and at Claude Code's own supervisor and pty hosts, wherever they hang. A
 * `claude attach` under a task can start the supervisor as its child, and every session
 * started since then sits under that task's.
 */
import { claudeProcessKind, claudeSubcommand } from '@main/claudeContract/processCommands';
import { driftValue } from '@main/claudeContract/types';
import { childIndex, descend } from './treeWalk';

/** A session Claude Code lists with a pid: a task's of this Dash, another Dash's, the person's own. */
export interface ListedSession {
  pid: number;
  /** One the supervisor runs, not a `claude` in somebody's terminal. */
  background: boolean;
  /** Not listed as stopped. */
  running: boolean;
}

export interface OwnershipFacts {
  /** Every one, whatever its kind and state. */
  listed: readonly ListedSession[];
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
      at: ShapeAt;
      value?: string;
    };

/** The process that doesn't read as expected. The first is about the task's own session, the
 *  others about any session in the listing. */
type ShapeAt = 'session-parent' | 'listed-session' | 'listed-session-parent' | 'pty-host-parent';

export interface TaskOwned {
  /** What counts to the session, without it. Not what may be signalled: that is `endable`. */
  pids: ReadonlySet<number>;
  /** The session's direct children among `pids`: one per thing it started. */
  tops: readonly number[];
  /** The top this Dash runs under: counted, never signalled, never called left running. */
  dashTop: number | null;
  /** Why none of it may be signalled; null when it may. */
  doubt: OwnershipDoubt | null;
}

export interface ProcessOwnership {
  /** What counts to `rootPid`, without it: its subtree but for background sessions and Claude
   *  Code's own. A `claude` somebody runs in a terminal counts where it hangs. */
  below(rootPid: number): ReadonlySet<number>;
  /** What the task with this session owns; nothing for a session that isn't in the listing. */
  task(sessionPid: number): TaskOwned;
  /** Which of `roots`, processes the session at `sessionPid` started, may be signalled, with what
   *  is under them. Never a session Claude Code lists, of any kind, a stopped one's pid too, nor
   *  its own processes, nor anything under one of those; nor what this Dash runs under. */
  endable(roots: Iterable<number>, sessionPid: number): ReadonlySet<number>;
  /** Why `pids` may not be signalled, though `endable`; null when they may. */
  doubtAbout(pids: ReadonlySet<number>): OwnershipDoubt | null;
}

interface Row {
  pid: number;
  ppid: number;
  command?: string;
}

const NOTHING: Omit<TaskOwned, 'doubt'> = { pids: new Set(), tops: [], dashTop: null };

/** Whether a command line is Claude Code's supervisor, a pty host or a session: never a task's. */
export function isClaudesOwn(command: string | undefined): boolean {
  const kind = claudeProcessKind(command);
  return kind === 'supervisor' || kind === 'pty-host' || kind === 'session';
}

export function processOwnership(
  rows: readonly Row[],
  { listed, dashPid }: OwnershipFacts,
): ProcessOwnership {
  const children = childIndex(rows);
  const byPid = new Map(rows.map((r) => [r.pid, r]));

  const running = listed.filter((s) => s.running);
  const countedApart = new Set(running.filter((s) => s.background).map((s) => s.pid));
  const isCut = (pid: number): boolean =>
    countedApart.has(pid) || isClaudesOwn(byPid.get(pid)?.command);
  const below = (rootPid: number): ReadonlySet<number> =>
    descend(children, children.get(rootPid) ?? [], (pid) => pid === rootPid || isCut(pid));

  const unknownShape = (at: ShapeAt, command: string | undefined): OwnershipDoubt => {
    const value = driftValue(claudeSubcommand(command));
    return { why: 'unknown-shape', at, ...(value !== undefined && { value }) };
  };

  /** A process that doesn't read as Claude Code names it, anywhere in the listing: a task's
   *  session can be of an older version than the supervisor that came to hang under it. */
  const findListingDoubt = (): OwnershipDoubt | null => {
    for (const { pid } of running) {
      const session = byPid.get(pid);
      if (!session) continue;
      if (claudeProcessKind(session.command) === null) {
        return unknownShape('listed-session', session.command);
      }
      const parent = byPid.get(session.ppid)?.command;
      const kind = claudeProcessKind(parent);
      // A session can start another itself, as `claude -p` in a Bash call; no pty host is listed.
      const isUnderSession = kind === 'session' || running.some((s) => s.pid === session.ppid);
      if (kind !== null && kind !== 'pty-host' && !isUnderSession) {
        return unknownShape('listed-session-parent', parent);
      }
    }
    for (const row of rows) {
      if (claudeProcessKind(row.command) !== 'pty-host') continue;
      const parent = byPid.get(row.ppid)?.command;
      const kind = claudeProcessKind(parent);
      // Under a host it is that host's child, forked and not yet running its own program.
      if (kind === null || kind === 'supervisor' || kind === 'pty-host') continue;
      return unknownShape('pty-host-parent', parent);
    }
    return null;
  };
  const listingDoubt = findListingDoubt();

  /** What only the supervisor or a pty host starts, right under one of `pids`: that one is
   *  Claude Code's own, though its command doesn't say so. */
  const doubtWithin = (pids: ReadonlySet<number>): OwnershipDoubt | null => {
    for (const pid of pids) {
      for (const child of children.get(pid) ?? []) {
        const isHost = claudeProcessKind(byPid.get(child)?.command) === 'pty-host';
        if (!isHost && !countedApart.has(child)) continue;
        const at = isHost ? 'pty-host-parent' : 'listed-session-parent';
        return unknownShape(at, byPid.get(pid)?.command);
      }
    }
    return null;
  };

  const doubtAbout = (pids: ReadonlySet<number>): OwnershipDoubt | null =>
    listingDoubt ?? doubtWithin(pids);

  /** By its parent, as a session's own first argument can be any flag it was started with. */
  const doubtOf = (session: Row, pids: ReadonlySet<number>): OwnershipDoubt | null => {
    const parent = byPid.get(session.ppid)?.command;
    if (claudeProcessKind(parent) !== 'pty-host') return unknownShape('session-parent', parent);
    return doubtAbout(pids);
  };

  /** This Dash and every process above it, by parent alone: a cut between two of them doesn't
   *  make what this Dash hangs from safe to end. */
  const dashLine = new Set<number>();
  for (let pid: number | undefined = dashPid; pid !== undefined && !dashLine.has(pid); ) {
    dashLine.add(pid);
    pid = byPid.get(pid)?.ppid;
  }

  const listedPids = new Set(listed.map((s) => s.pid));
  const isSpared = (pid: number): boolean =>
    listedPids.has(pid) || isClaudesOwn(byPid.get(pid)?.command);
  const isUnderSpared = (pid: number, sessionPid: number): boolean => {
    const seen = new Set([pid]);
    for (let at = byPid.get(pid)?.ppid; at !== undefined && at !== sessionPid; ) {
      if (isSpared(at)) return true;
      if (seen.has(at)) return false;
      seen.add(at);
      at = byPid.get(at)?.ppid;
    }
    return false;
  };

  return {
    below,
    endable(roots, sessionPid) {
      const mayEnd = [...roots].filter(
        (pid) => !dashLine.has(pid) && !isUnderSpared(pid, sessionPid),
      );
      return descend(children, mayEnd, (pid) => pid === sessionPid || isSpared(pid));
    },
    doubtAbout,
    task(sessionPid) {
      const session = byPid.get(sessionPid);
      if (!session) return { ...NOTHING, doubt: null };
      if (claudeProcessKind(session.command) === null) {
        return { ...NOTHING, doubt: { why: 'session-not-claude' } };
      }
      const pids = below(sessionPid);
      const tops = (children.get(sessionPid) ?? []).filter((pid) => pids.has(pid));
      return {
        pids,
        tops,
        dashTop: tops.find((pid) => dashLine.has(pid)) ?? null,
        doubt: doubtOf(session, pids),
      };
    },
  };
}
