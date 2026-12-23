/**
 * What counts to a task of the machine's processes, for Dash's figures: its session's subtree,
 * cut at every other background session and at Claude Code's own supervisor and pty hosts,
 * wherever they hang. A `claude attach` under a task can start the supervisor as its child, and
 * every session started since then sits under that task's.
 *
 * It is not what may be signalled. The cuts go by Claude Code's names and its own listing, so a
 * process it renames counts to the wrong task: a few MB too many here, another task's session
 * ended there.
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
}

export interface TaskOwned {
  /** What counts to the session in the figures, without it. Not what may be signalled. */
  pids: ReadonlySet<number>;
  /** The session's direct children among `pids`: one per thing it started. */
  tops: readonly number[];
  /** The session's pid doesn't read as Claude Code: it was given to another program, or Claude
   *  Code's binary has another name. Nothing counts to it then. */
  doubt: 'session-not-claude' | null;
}

export interface ProcessOwnership {
  /** What counts to `rootPid` in the figures, without it: its subtree but for background sessions
   *  and Claude Code's own. A `claude` somebody runs in a terminal counts where it hangs. */
  below(rootPid: number): ReadonlySet<number>;
  /** What counts to the task with this session; nothing for a session that isn't in the listing. */
  task(sessionPid: number): TaskOwned;
}

interface Row {
  pid: number;
  ppid: number;
  command?: string;
}

const NOTHING: Omit<TaskOwned, 'doubt'> = { pids: new Set(), tops: [] };

export function processOwnership(
  rows: readonly Row[],
  { listed }: OwnershipFacts,
): ProcessOwnership {
  const children = childIndex(rows);
  const byPid = new Map(rows.map((r) => [r.pid, r]));

  const countedApart = new Set(listed.filter((s) => s.running && s.background).map((s) => s.pid));
  const isCut = (pid: number): boolean => {
    if (countedApart.has(pid)) return true;
    const kind = claudeProcessKind(byPid.get(pid)?.command);
    return kind === 'supervisor' || kind === 'pty-host' || kind === 'session';
  };
  const below = (rootPid: number): ReadonlySet<number> =>
    descend(children, children.get(rootPid) ?? [], (pid) => pid === rootPid || isCut(pid));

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
      return { pids, tops, doubt: null };
    },
  };
}
