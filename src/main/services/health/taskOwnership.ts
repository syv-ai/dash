/**
 * What of the machine's processes is a task's, by two rules, as the two uses can't be wrong the
 * same way.
 *
 * What counts to it, for Dash's figures (`below`, `task`): its session's subtree, cut at every
 * other background session and at Claude Code's own supervisor and pty hosts, wherever they hang. A
 * `claude attach` under a task can start the supervisor as its child, and every session started
 * since then sits under that task's. These cuts go by Claude Code's names and its own listing, so a
 * process it renames counts to the wrong task: a few MB too many.
 *
 * What may be signalled (`endable`): only what is in the kernel session of something its session
 * started. The supervisor, every pty host, every running session and every attach client lead one
 * of their own, whatever they are called. A process that leads none has never called `setsid`, so
 * it is in the session its parent was in. Names and the listing can only take from that.
 */
import { claudeProcessKind } from '@main/claudeContract/processCommands';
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

export interface TaskOwned {
  /** What counts to the session in the figures, without it. Not what may be signalled: that is
   *  `endable`. */
  pids: ReadonlySet<number>;
  /** The session's direct children among `pids`: one per thing it started. */
  tops: readonly number[];
  /** The top this Dash runs under: counted, never signalled, never called left running. */
  dashTop: number | null;
  /** The session's pid doesn't read as Claude Code: it was given to another program, or Claude
   *  Code's binary has another name. Nothing counts to it then, and nothing may be signalled. */
  doubt: 'session-not-claude' | null;
}

export interface ProcessOwnership {
  /** What counts to `rootPid` in the figures, without it: its subtree but for background sessions
   *  and Claude Code's own. A `claude` somebody runs in a terminal counts where it hangs. */
  below(rootPid: number): ReadonlySet<number>;
  /** What counts to the task with this session; nothing for a session that isn't in the listing. */
  task(sessionPid: number): TaskOwned;
  /** Which of `roots`, processes the session at `sessionPid` started, may be signalled, with what
   *  is under them up to the next leader of a kernel session. Never a session Claude Code lists, of
   *  any kind, a stopped one's pid too, nor its own processes, nor anything under one of those; nor
   *  what this Dash runs under. */
  endable(roots: Iterable<number>, sessionPid: number): ReadonlySet<number>;
}

interface Row {
  pid: number;
  ppid: number;
  command?: string;
  /** Whether it leads a kernel session; one that doesn't say is taken to. */
  leadsSession?: boolean;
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

  const countedApart = new Set(listed.filter((s) => s.running && s.background).map((s) => s.pid));
  const isCut = (pid: number): boolean =>
    countedApart.has(pid) || isClaudesOwn(byPid.get(pid)?.command);
  const below = (rootPid: number): ReadonlySet<number> =>
    descend(children, children.get(rootPid) ?? [], (pid) => pid === rootPid || isCut(pid));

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
    // Pid 1 is no session, whatever the listing says, and every orphan is under it.
    for (let at = byPid.get(pid)?.ppid; at !== undefined && at > 1 && at !== sessionPid; ) {
      if (isSpared(at)) return true;
      if (seen.has(at)) return false;
      seen.add(at);
      at = byPid.get(at)?.ppid;
    }
    return false;
  };

  return {
    below,
    task(sessionPid) {
      const session = byPid.get(sessionPid);
      if (!session) return { ...NOTHING, doubt: null };
      if (claudeProcessKind(session.command) === null) {
        return { ...NOTHING, doubt: 'session-not-claude' };
      }
      const pids = below(sessionPid);
      const tops = (children.get(sessionPid) ?? []).filter((pid) => pids.has(pid));
      return { pids, tops, dashTop: tops.find((pid) => dashLine.has(pid)) ?? null, doubt: null };
    },
    endable(roots, sessionPid) {
      const given = new Set(roots);
      const isApart = (pid: number): boolean =>
        !given.has(pid) && byPid.get(pid)?.leadsSession !== false;
      const mayEnd = [...given].filter(
        (pid) => !dashLine.has(pid) && !isUnderSpared(pid, sessionPid),
      );
      return descend(
        children,
        mayEnd,
        (pid) => pid === sessionPid || isSpared(pid) || isApart(pid),
      );
    },
  };
}
