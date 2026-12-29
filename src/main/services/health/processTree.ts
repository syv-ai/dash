/** What Dash reads out of one listing (`host/`); pure, so what reads and signals processes stays a
 *  thin shell. */
import { maskCommandSecrets } from '@shared/maskCredentials';
import { isLeftRunning, type TaskProcess } from '@shared/systemHealth';
import type { PortsByPid, ProcRow } from './host/types';
import { isConsoleHost, programOf, windowsProgram } from './program';
import type { Detached, TaskOwned } from './taskOwnership';
import { childIndex, descend } from './treeWalk';

/** Whether `row` is the process that had its pid and started at `startedAt`: Linux works a start
 *  out from the boot time, which can shift by a second. */
export function isSameStart(row: ProcRow, startedAt: number): boolean {
  return Math.abs(row.startedAt - startedAt) <= (row.isStartExact ? 0 : 1_000);
}

/** Which of `before` still run, as `rows` lists them now. */
export function stillRunning(before: readonly ProcRow[], rows: readonly ProcRow[]): ProcRow[] {
  const now = new Map(rows.map((r) => [r.pid, r]));
  return before.flatMap(({ pid, startedAt }) => {
    const row = now.get(pid);
    return row && isSameStart(row, startedAt) ? [row] : [];
  });
}

/** `rows` without what has come to lead a kernel session since `before` listed it: it has left
 *  the one it was found in, as a daemon does. */
export function inSameSession(before: readonly ProcRow[], rows: readonly ProcRow[]): ProcRow[] {
  const led = new Map(before.map((r) => [r.pid, r.leadsSession]));
  return rows.filter((r) => !r.leadsSession || led.get(r.pid));
}

/** What the processes in `ended` started as they ended and that went on without them, of what `rows`
 *  lists now and `before` didn't. Its parent is pid 1 or a subreaper by then, so only the process
 *  group it was born in still tells whose it is; on Windows it goes on naming the one that ended,
 *  whose pid may have been another's since. */
export function orphanedSince(
  before: readonly ProcRow[],
  ended: readonly ProcRow[],
  rows: readonly ProcRow[],
): ProcRow[] {
  const groups = new Set(ended.flatMap((r) => r.pgid ?? []));
  const startOf = new Map(ended.map((r) => [r.pid, r.startedAt]));
  const members = rows.filter(
    (r) =>
      (r.pgid !== undefined && groups.has(r.pgid)) ||
      (r.orphanOf !== undefined && (startOf.get(r.orphanOf) ?? Infinity) <= r.startedAt),
  );
  const ran = new Set([...stillRunning(before, members), ...stillRunning(ended, members)]);
  const pids = new Set(members.map((r) => r.pid));
  return members.filter((r) => !ran.has(r) && !pids.has(r.ppid));
}

/** Those of `rows` that none of the others started. */
export function topmost(rows: readonly ProcRow[]): ProcRow[] {
  const pids = new Set(rows.map((r) => r.pid));
  return rows.filter((r) => !pids.has(r.ppid));
}

/** The rows of `pids`, each process before its parent: the order to signal them in. */
export function childrenFirst(rows: readonly ProcRow[], pids: ReadonlySet<number>): ProcRow[] {
  const held = new Map(rows.filter((r) => pids.has(r.pid)).map((r) => [r.pid, r]));
  const tops = [...held.values()].filter((r) => !held.has(r.ppid)).map((r) => r.pid);
  // `descend` adds a process after its parent.
  const parentsFirst = [...descend(childIndex([...held.values()]), tops)];
  return parentsFirst.reverse().flatMap((pid) => held.get(pid) ?? []);
}

/** Every pid in the subtrees of `rootPids`, the roots included: the processes
 *  worth measuring, so the footprint read never walks the whole system. */
export function subtreePids(rows: readonly ProcRow[], rootPids: Iterable<number>): Set<number> {
  return descend(childIndex(rows), rootPids);
}

const SHELLS = new Set([
  'sh',
  'bash',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'tcsh',
  'csh',
  'nu',
  'pwsh',
  'powershell',
  'cmd',
  // The zsh that runs Claude Code's own `grep` or `find` function, which leaves it this title.
  '_',
]);

/** Whether a command line runs a shell, by its program's name. */
export function isShellCommand(command: string): boolean {
  const line = command.trim();
  const program = windowsProgram(line) ?? line.split(/\s+/)[0] ?? '';
  const name = (program.split(/[/\\]/).pop() ?? '')
    .replace(/^-/, '') // a login shell's argv[0]
    .replace(/\.exe$/i, '')
    .toLowerCase();
  return SHELLS.has(name);
}

const COMMAND_MAX_CHARS = 200;
/** As much of a command line as is looked through for secrets: one can be a megabyte. */
const COMMAND_SCAN_CHARS = 4_096;

/** A command line to show: its secrets masked, then cut. */
export function shownCommand(command: string): string {
  // The word at the scan's end goes too: half a secret isn't recognised as one.
  const scanned =
    command.length > COMMAND_SCAN_CHARS
      ? command.slice(0, command.lastIndexOf(' ', COMMAND_SCAN_CHARS) + 1).trimEnd()
      : command;
  return maskCommandSecrets(scanned).slice(0, COMMAND_MAX_CHARS);
}

/**
 * What a task has started, under its session (`owned`) or on its own, heaviest first: one entry
 * per top, with everything under it that is the task's. Each is named after
 * the first program below its shells, down the heaviest branch: a Bash call's
 * direct child is a shell whose command line is Claude Code's setup, and what
 * it runs is below that. Only a shell with nothing under it gives its own name.
 * `flag` false marks none by its size as left running; the one this Dash runs under never is.
 */
export function taskProcesses(
  rows: readonly ProcRow[],
  { owned, detached }: { owned?: TaskOwned; detached?: Detached },
  bytesByPid: ReadonlyMap<number, number>,
  {
    now,
    flag,
    endCountOf,
    portsByPid,
  }: {
    now: number;
    flag: boolean;
    endCountOf: (top: number, isDetached: boolean) => number;
    portsByPid: PortsByPid;
  },
): TaskProcess[] {
  const held = rows.filter((r) => owned?.pids.has(r.pid) || detached?.pids.has(r.pid));
  const children = childIndex(held);
  const byPid = new Map(held.map((r) => [r.pid, r]));

  const bytesOf = (tree: Iterable<number>): number => {
    let bytes = 0;
    for (const pid of tree) bytes += bytesByPid.get(pid) ?? 0;
    return bytes;
  };
  /** The command line of what `childPid` runs below its shells. */
  const lineOf = (childPid: number): string => {
    let pid = childPid;
    for (;;) {
      const command = byPid.get(pid)?.command ?? '';
      const below = (children.get(pid) ?? []).filter(
        (p) => !isConsoleHost(byPid.get(p)?.command ?? ''),
      );
      if (below.length === 0 || !isShellCommand(command)) return command;
      const weighed = below.map((p) => ({ pid: p, bytes: bytesOf(descend(children, [p])) }));
      pid = weighed.reduce((a, b) => (b.bytes > a.bytes ? b : a)).pid;
    }
  };

  const alone = new Set(detached?.tops);
  return [...(owned?.tops ?? []), ...alone]
    .flatMap((pid) => byPid.get(pid) ?? [])
    .map(({ pid, startedAt }) => {
      const isDetached = alone.has(pid);
      const tree = descend(children, [pid]);
      const ageSec = Math.max(0, Math.floor((now - startedAt) / 1000));
      const memoryBytes = bytesOf(tree);
      const line = lineOf(pid);
      const { name, isApp } = programOf(line);
      return {
        pid,
        startedAt,
        command: shownCommand(line),
        program: { name: shownCommand(name), isApp },
        ageSec,
        memoryBytes,
        processCount: tree.size,
        ports: [...new Set([...tree].flatMap((p) => portsByPid.get(p) ?? []))].sort(
          (a, b) => a - b,
        ),
        endCount: endCountOf(pid, isDetached),
        detached: isDetached,
        leftRunning:
          (flag || isDetached) &&
          pid !== owned?.dashTop &&
          isLeftRunning({ ageSec, memoryBytes, detached: isDetached }),
      };
    })
    .sort((a, b) => b.memoryBytes - a.memoryBytes);
}
