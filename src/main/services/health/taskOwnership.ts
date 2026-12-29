/**
 * What of the machine's processes is a task's. What runs under its session is, by two rules, as the
 * two uses can't be wrong the same way; what no session is above is the task's whose tag it carries.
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
 * it is in the session of whoever started it. That is its parent, but for an orphan a Linux
 * subreaper took in, so there the session's id has to be the parent's too. Names, the listing and
 * where a listed session hangs can only take from that. Windows has no kernel sessions, so there
 * these are all that takes: the names of the supervisor and the pty hosts, and by itself the listing.
 *
 * What runs on its own (`detached`): the tag a process was started with places it only where the
 * parent links don't, under no session, nothing of Claude Code's and not Dash. Most programs under
 * a session show no tag, and a supervisor that a Dash inside a task started hands that task's to
 * every session, so where both speak the links are right. It is told and shown apart, and counts
 * neither to the figures nor to what ends with the session: only the person ends it (Stop).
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

/** What processes say of themselves in the environment they started with (`processTags.ts`). */
export interface ProcessTags {
  /** The task each process names, by its pid; the task may be deleted. Not another Dash's. */
  taskOf: ReadonlyMap<number, string>;
  /** Those whose environment the system doesn't show: on macOS every program of
   *  Apple's, and any that has written its title over it. */
  hidden: ReadonlySet<number>;
}

export const NO_TAGS: ProcessTags = { taskOf: new Map(), hidden: new Set() };

/** What a task started that no session is above any more. */
export interface Detached {
  pids: ReadonlySet<number>;
  /** One per thing that runs on its own. */
  tops: readonly number[];
}

export interface ProcessOwnership {
  /** What counts to `rootPid` in the figures, without it: its subtree but for background sessions
   *  and Claude Code's own. A `claude` somebody runs in a terminal counts where it hangs. */
  below(rootPid: number): ReadonlySet<number>;
  /** What counts to the task with this session; nothing for a session that isn't in the listing. */
  task(sessionPid: number): TaskOwned;
  /** Which of `roots`, processes the session at `sessionPid` started (null for ones that run on
   *  their own), may be signalled, with what is under them up to the next leader of a kernel
   *  session. Never a session Claude Code lists, of any kind, a stopped one's pid too, nor its own
   *  processes, nor anything under one of those; nor what this Dash runs under. */
  endable(roots: Iterable<number>, sessionPid: number | null): ReadonlySet<number>;
  /** What runs apart from `ended`, an answer of `endable`'s, in whole branches: those it stopped
   *  at, and those from `known`, seen apart before. Never a branch that is or holds what
   *  `endable` spares by itself: those are Claude Code's sessions, and no task's to tell of. */
  leftApart(ended: ReadonlySet<number>, known?: Iterable<number>): ReadonlySet<number>;
  /** Whether a session somebody runs in a terminal is under `pid`, which may hold that terminal:
   *  the session would end with it. A background one has its terminal from its pty host. */
  holdsSession(pid: number): boolean;
  /** The processes the parent links place nowhere: the only ones a tag is asked of. */
  unplaced(): ReadonlySet<number>;
  /** What runs on its own of each task `tags` name, by the task's id. A process under another
   *  tagged one is part of that, whatever its own tag says. */
  detached(tags: ProcessTags): ReadonlyMap<string, Detached>;
}

interface Row {
  pid: number;
  ppid: number;
  command?: string;
  /** Whether it leads a kernel session; one that doesn't say is taken to. */
  leadsSession?: boolean;
  /** The kernel session's id, where the listing has it. */
  sid?: number;
}

const NOTHING: Omit<TaskOwned, 'doubt'> = { pids: new Set(), tops: [], dashTop: null };

/** Whether a command line is Claude Code's supervisor, a pty host or a session: never a task's. A
 *  session's on Windows says only `claude.exe --session-id …` or `--resume …`, as a person's own can,
 *  so there `processOwnership` tells it by its pty host. */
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
  /** What runs the background sessions, by where they hang: a pty host, or the supervisor itself,
   *  and what is above that. Not for a stopped one, whose pid may be any process's by now. */
  const hosts = new Set<number>();
  for (const pid of countedApart) {
    const parent = byPid.get(pid)?.ppid;
    const grandparent = parent === undefined ? undefined : byPid.get(parent)?.ppid;
    for (const host of [parent, grandparent]) if (host !== undefined) hosts.add(host);
  }
  const commandOf = (pid: number | undefined) => byPid.get(pid ?? 0)?.command;
  const isClaudes = (pid: number): boolean =>
    listedPids.has(pid) ||
    isClaudesOwn(commandOf(pid)) ||
    claudeProcessKind(commandOf(byPid.get(pid)?.ppid)) === 'pty-host';
  const isSpared = (pid: number): boolean => hosts.has(pid) || isClaudes(pid);
  const isUnderSpared = (pid: number, sessionPid: number | null): boolean => {
    const seen = new Set([pid]);
    // Pid 1 is no session, whatever the listing says, and every orphan is under it. Nor does what
    // is under a host count: on Linux that can be `systemd --user`, which orphans go to as well.
    for (let at = byPid.get(pid)?.ppid; at !== undefined && at > 1 && at !== sessionPid; ) {
      if (isClaudes(at)) return true;
      if (seen.has(at)) return false;
      seen.add(at);
      at = byPid.get(at)?.ppid;
    }
    return false;
  };

  const isPlaced = (pid: number): boolean => {
    const seen = new Set<number>();
    // Pid 1 has every orphan under it, so it places none.
    for (let at: number | undefined = pid; at !== undefined && at > 1 && !seen.has(at); ) {
      if (at === dashPid || isClaudes(at)) return true;
      seen.add(at);
      at = byPid.get(at)?.ppid;
    }
    return pid <= 1 || dashLine.has(pid) || hosts.has(pid);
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
      const isApart = (pid: number): boolean => {
        if (given.has(pid)) return false;
        const row = byPid.get(pid);
        return row?.leadsSession !== false || row.sid !== byPid.get(row.ppid)?.sid;
      };
      const mayEnd = [...given].filter(
        (pid) => !dashLine.has(pid) && !isUnderSpared(pid, sessionPid),
      );
      return descend(
        children,
        mayEnd,
        (pid) => pid === sessionPid || isSpared(pid) || isApart(pid),
      );
    },
    leftApart(ended, known = []) {
      const heads = [...[...ended].flatMap((pid) => children.get(pid) ?? []), ...known];
      const apart = new Set<number>();
      for (const head of heads) {
        if (ended.has(head) || !byPid.has(head)) continue;
        const branch = descend(children, [head]);
        if (![...branch].some(isSpared)) for (const pid of branch) apart.add(pid);
      }
      return apart;
    },
    holdsSession: (pid) =>
      listed.some((s) => !s.background && descend(children, [pid], isCut).has(s.pid)),
    unplaced: () => new Set(rows.filter((r) => !isPlaced(r.pid)).map((r) => r.pid)),
    detached({ taskOf, hidden }) {
      const isCut = (pid: number): boolean => dashLine.has(pid) || isSpared(pid);
      const taskOfTop = new Map<number, string>();
      for (const { pid } of rows) {
        if (!taskOf.has(pid) || isPlaced(pid)) continue;
        /** What is above it, nearest first, up to what is nobody's. */
        const line = [pid];
        for (let at = byPid.get(pid)?.ppid; at !== undefined && at > 1; at = byPid.get(at)?.ppid) {
          if (!byPid.has(at) || isCut(at) || line.includes(at)) break;
          line.push(at);
        }
        let top = line.map((at) => taskOf.has(at)).lastIndexOf(true);
        const taskId = taskOf.get(line[top]!)!;
        // `nohup sh run.sh &`: the shell shows no tag, and would start again what is under it.
        while (hidden.has(line[top + 1] ?? 0)) top += 1;
        if (!taskOfTop.has(line[top]!)) taskOfTop.set(line[top]!, taskId);
      }
      const tasks = new Map<string, Detached>();
      for (const taskId of new Set(taskOfTop.values())) {
        const tops = [...taskOfTop].filter(([, id]) => id === taskId).map(([pid]) => pid);
        tasks.set(taskId, { tops, pids: descend(children, tops, isCut) });
      }
      return tasks;
    },
  };
}
