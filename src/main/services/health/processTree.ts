/** What Dash reads out of one `ps` listing (`processListing.ts`); pure, so what reads and
 *  signals processes stays a thin shell. */
import { maskCommandSecrets } from '@shared/maskCredentials';
import { isLeftRunning, type TaskProcess } from '@shared/systemHealth';
import type { PortsByPid } from './listeningPorts';
import { programOf } from './program';
import type { Detached, TaskOwned } from './taskOwnership';
import { childIndex, descend } from './treeWalk';

/** One process of a `ps` listing. Its pid and start time together are its identity: a pid is
 *  given again, and a process can rewrite its command. */
export interface ProcRow {
  pid: number;
  ppid: number;
  /** Resident set size in KiB, as `ps` prints it. */
  rssKb: number;
  /** When it started (ms), to the second. */
  startedAt: number;
  /** Whether it leads a kernel session (`setsid`): only the process itself can become a leader,
   *  and none can stop being one. */
  leadsSession: boolean;
  /** Its process group's id: a child is in its parent's until it makes one, and keeps it when the
   *  parent ends. */
  pgid?: number;
  /** Its kernel session's id: on Linux only, macOS prints none. */
  sid?: number;
  command: string;
}

const PS_LINE =
  /^\s*(\d+)\s+(\d+)\s+(?:(\d+)\s+)?(?:(\d+)\s+)?([^\s\d]\S*)\s+(\d+)\s+\w{3} (\w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})(?:\s+(\S.*))?$/s;

/** Parse `ps -A -o pid=,ppid=,pgid=,sid=,stat=,rss=,lstart=,args=`, with or without `pgid` and
 *  `sid`, its times in the C locale and UTC.
 *  Any other line is skipped, and so is a zombie: it has ended, and only its parent hasn't
 *  asked how. */
export function parsePs(stdout: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of stdout.split('\n')) {
    const m = PS_LINE.exec(line);
    const startedAt = m ? Date.parse(`${m[7]} UTC`) : NaN;
    if (!m || Number.isNaN(startedAt) || m[5]!.startsWith('Z')) continue;
    const pid = Number(m[1]);
    if (pid <= 0) continue;
    const command = (m[8] ?? '').trimEnd();
    // The first letter is the state, where `s` never stands but `S` does.
    const leadsSession = m[5]!.includes('s', 1);
    rows.push({
      pid,
      ppid: Number(m[2]),
      ...(m[3] && { pgid: Number(m[3]) }),
      ...(m[4] && { sid: Number(m[4]) }),
      rssKb: Number(m[6]),
      startedAt,
      leadsSession,
      command,
    });
  }
  return rows;
}

/** Whether two readings of a start time are of one process: Linux works it out from the boot
 *  time, which can shift by a second. */
export function isSameStart(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1_000;
}

/** Which of `before` still run, as `rows` lists them now. */
export function stillRunning(before: readonly ProcRow[], rows: readonly ProcRow[]): ProcRow[] {
  const now = new Map(rows.map((r) => [r.pid, r]));
  return before.flatMap(({ pid, startedAt }) => {
    const row = now.get(pid);
    return row && isSameStart(row.startedAt, startedAt) ? [row] : [];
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
 *  group it was born in still tells whose it is. */
export function orphanedSince(
  before: readonly ProcRow[],
  ended: readonly ProcRow[],
  rows: readonly ProcRow[],
): ProcRow[] {
  const groups = new Set(ended.flatMap((r) => r.pgid ?? []));
  const members = rows.filter((r) => r.pgid !== undefined && groups.has(r.pgid));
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

/**
 * macOS physical footprint (`ri_phys_footprint`, Activity Monitor's Memory) for
 * each pid argument, one `<pid> <bytes>` line each. RSS misleads there: it counts
 * shared pages and drops compressed ones (1.36 GB RSS against a 74 MB footprint).
 *
 * Node has no binding and `top` costs ~0.6 s of CPU, so this makes libproc's call
 * through the system Perl: syscall `proc_info` (336), PROC_INFO_CALL_PIDRUSAGE (9),
 * RUSAGE_INFO_V0 (0), `ri_phys_footprint` at byte 72 (a 16-byte uuid, then seven
 * uint64s). ~5 ms for a few dozen pids; an unreadable pid prints nothing.
 */
/** macOS's own Perl, by path: a Homebrew Perl ahead of it on PATH may be built
 *  without `syscall` ("The syscall function is unimplemented"). */
export const SYSTEM_PERL = '/usr/bin/perl';

export const FOOTPRINT_PERL = [
  'for (@ARGV) {',
  '  my $b = "\\0" x 96;',
  '  print "$_ ", unpack("Q<", substr($b, 72, 8)), "\\n" if syscall(336, 9, $_ + 0, 0, 0, $b, 96) == 0;',
  '}',
].join('\n');

/** Parse FOOTPRINT_PERL's `<pid> <bytes>` lines; anything else is skipped. */
export function parseFootprints(stdout: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) out.set(Number(m[1]), Number(m[2]));
  }
  return out;
}

/** Every pid in the subtrees of `rootPids`, the roots included: the processes
 *  worth measuring, so the footprint read never walks the whole system. */
export function subtreePids(rows: readonly ProcRow[], rootPids: Iterable<number>): Set<number> {
  return descend(childIndex(rows), rootPids);
}

/** Each row's RSS in bytes: the memory map where no footprint is to be had. */
export function rssBytes(rows: readonly ProcRow[]): Map<number, number> {
  return new Map(rows.map((r) => [r.pid, r.rssKb * 1024]));
}

/** Footprint where it was read, RSS for the rest (a process another user owns,
 *  such as a `sudo` in a terminal, has no readable footprint). */
export function footprintOrRss(
  rows: readonly ProcRow[],
  footprints: ReadonlyMap<number, number>,
): Map<number, number> {
  const out = rssBytes(rows);
  for (const [pid, bytes] of footprints) out.set(pid, bytes);
  return out;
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
  const program = command.trim().split(/\s+/)[0] ?? '';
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
      const below = children.get(pid) ?? [];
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
