/** Process-tree memory from one `ps -A -o pid=,ppid=,rss=[,etime=,args=]` listing;
 *  pure, so SystemHealthService's sampling stays a thin shell. */
import { maskCommandSecrets } from '@shared/maskCredentials';
import { isLeftRunning, type TaskProcess } from '@shared/systemHealth';

interface Proc {
  pid: number;
  ppid: number;
  /** The command line, when the listing asked for `args=`. */
  command?: string;
}

/** A process as `ps -A -o pid=,ppid=,lstart=,args=` lists it: pid and start time together
 *  are its identity, as a pid is given again and a process can rewrite its command. */
export interface StartedProc extends Proc {
  startedAt: number;
}

export interface ProcRow extends Proc {
  /** Resident set size in KiB, as `ps` prints it. */
  rssKb: number;
  /** How long it has run, when the listing asked for `etime=`. */
  elapsedSec?: number;
}

/** `ps`'s `etime`, `[[dd-]hh:]mm:ss`, in seconds. (Only Linux has `etimes`.) */
function parseElapsed(etime: string): number | undefined {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime);
  if (!m) return undefined;
  const [days, hours, minutes, seconds] = m.slice(1).map((part) => Number(part ?? 0));
  return ((days! * 24 + hours!) * 60 + minutes!) * 60 + seconds!;
}

/** Parse `ps -A -o pid=,ppid=,rss=[,etime=,args=]` output. Lines that don't start
 *  with three whole numbers are skipped; what follows `etime` is the command. */
export function parsePs(stdout: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^(\d+)\s+(\d+)\s+(\d+)(?:\s+(\S+)(?:\s+(\S.*))?)?$/.exec(line.trim());
    if (!m) continue;
    const pid = Number(m[1]);
    if (pid <= 0) continue;
    const row: ProcRow = { pid, ppid: Number(m[2]), rssKb: Number(m[3]) };
    const elapsedSec = m[4] ? parseElapsed(m[4]) : undefined;
    if (elapsedSec !== undefined) row.elapsedSec = elapsedSec;
    if (m[5]) row.command = m[5];
    rows.push(row);
  }
  return rows;
}

/** Parse `ps -A -o pid=,ppid=,lstart=,args=`, read in the C locale and UTC. */
export function parsePsStarts(stdout: string): StartedProc[] {
  const rows: StartedProc[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+\w{3} (\w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(\S.*)$/.exec(line);
    const startedAt = m ? Date.parse(`${m[3]} UTC`) : NaN;
    if (!m || Number.isNaN(startedAt)) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), startedAt, command: m[4]!.trimEnd() });
  }
  return rows;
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

function childIndex(rows: readonly Proc[]): Map<number, number[]> {
  const children = new Map<number, number[]>();
  for (const r of rows) {
    // pid 0/1 parent everything orphaned; a self-parented row would loop.
    if (r.ppid === r.pid) continue;
    const list = children.get(r.ppid);
    if (list) list.push(r.pid);
    else children.set(r.ppid, [r.pid]);
  }
  return children;
}

/** Every pid in the subtrees of `rootPids`, the roots included: the processes
 *  worth measuring, so the footprint read never walks the whole system. */
export function subtreePids(rows: readonly Proc[], rootPids: Iterable<number>): Set<number> {
  return descend(childIndex(rows), rootPids);
}

function descend(
  children: ReadonlyMap<number, readonly number[]>,
  rootPids: Iterable<number>,
): Set<number> {
  const out = new Set<number>();
  const stack = [...rootPids];
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (out.has(pid)) continue;
    out.add(pid);
    for (const child of children.get(pid) ?? []) stack.push(child);
  }
  return out;
}

export interface TreeRoot<K> {
  key: K;
  pid: number;
}

/** Bytes held by each root's subtree at `bytesByPid`. Each process counts once,
 *  for the first root that reaches it, so list narrow roots (task sessions)
 *  before the wide one (main). A root missing from the listing counts itself
 *  (Windows has no `ps`); an exited one gets 0. */
export function subtreeBytes<K>(
  rows: readonly ProcRow[],
  roots: readonly TreeRoot<K>[],
  bytesByPid: ReadonlyMap<number, number>,
): Map<K, number> {
  const children = childIndex(rows);
  const taken = new Set<number>();
  const out = new Map<K, number>();
  for (const root of roots) {
    let bytes = 0;
    const stack = [root.pid];
    while (stack.length > 0) {
      const pid = stack.pop()!;
      if (taken.has(pid)) continue;
      taken.add(pid);
      bytes += bytesByPid.get(pid) ?? 0;
      for (const child of children.get(pid) ?? []) stack.push(child);
    }
    out.set(root.key, (out.get(root.key) ?? 0) + bytes);
  }
  return out;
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

/** Claude Code's own command line: `claude …`, its binary at a path (which may hold spaces, but
 *  not start a second path or a flag), named for its version, or npm's script under Node. */
const CLAUDE_COMMAND =
  /^(?:\/(?:(?! [-/]).)*\/)?(?:claude(?:\.exe)?|claude\/versions\/[^\s/]+)(?:\s|$)|^(?:\/(?:(?! [-/]).)*\/)?node\s(?:.*\/)?claude-code\/cli\.\w+(?:\s|$)/;

/** Whether a session's pid is still Claude Code: once it ends, any process may get the pid. */
export function isClaudeCommand(command: string | undefined): boolean {
  return CLAUDE_COMMAND.test(command?.slice(0, COMMAND_SCAN_CHARS) ?? '');
}

const COMMAND_MAX_CHARS = 200;
/** As much of a command line as is looked through for secrets: one can be a megabyte. */
const COMMAND_SCAN_CHARS = 4_096;

/** A command line to show: its secrets masked, then cut. */
function shownCommand(command: string): string {
  // The word at the scan's end goes too: half a secret isn't recognised as one.
  const scanned =
    command.length > COMMAND_SCAN_CHARS
      ? command.slice(0, command.lastIndexOf(' ', COMMAND_SCAN_CHARS) + 1).trimEnd()
      : command;
  return maskCommandSecrets(scanned).slice(0, COMMAND_MAX_CHARS);
}

/**
 * What a session has started, heaviest first: one entry per
 * direct child of `sessionPid`, with everything under it. Each is named after
 * the first program below its shells, down the heaviest branch: a Bash call's
 * direct child is a shell whose command line is Claude Code's setup, and what
 * it runs is below that. Only a shell with nothing under it gives its own name.
 * Nothing when `sessionPid` isn't Claude Code. `flag` false marks none as left running.
 */
export function taskProcesses(
  rows: readonly ProcRow[],
  sessionPid: number,
  bytesByPid: ReadonlyMap<number, number>,
  flag = true,
): TaskProcess[] {
  const children = childIndex(rows);
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  if (!isClaudeCommand(byPid.get(sessionPid)?.command)) return [];

  const bytesOf = (tree: Iterable<number>): number => {
    let bytes = 0;
    for (const pid of tree) bytes += bytesByPid.get(pid) ?? 0;
    return bytes;
  };
  const commandOf = (childPid: number): string => {
    let pid = childPid;
    for (;;) {
      const command = byPid.get(pid)?.command ?? '';
      const below = children.get(pid) ?? [];
      if (below.length === 0 || !isShellCommand(command)) return shownCommand(command);
      const weighed = below.map((p) => ({ pid: p, bytes: bytesOf(descend(children, [p])) }));
      pid = weighed.reduce((a, b) => (b.bytes > a.bytes ? b : a)).pid;
    }
  };

  return (children.get(sessionPid) ?? [])
    .map((pid) => {
      const tree = descend(children, [pid]);
      const ageSec = byPid.get(pid)?.elapsedSec ?? 0;
      const memoryBytes = bytesOf(tree);
      return {
        pid,
        command: commandOf(pid),
        ageSec,
        memoryBytes,
        processCount: tree.size,
        leftRunning: flag && isLeftRunning({ ageSec, memoryBytes }),
      };
    })
    .sort((a, b) => b.memoryBytes - a.memoryBytes);
}

/** The rows of `rootPids`' subtrees, each process before its parent: the order to signal them
 *  in. A subtree Dash itself runs in (a task's `pnpm dev`) is left out whole: its other
 *  processes are what that Dash runs on. */
function childrenFirst(
  rows: readonly StartedProc[],
  rootPids: readonly number[],
  dashPid: number,
): StartedProc[] {
  const children = childIndex(rows);
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const roots = rootPids.filter((pid) => !descend(children, [pid]).has(dashPid));
  // `descend` adds a process before anything under it.
  return [...descend(children, roots)].reverse().flatMap((pid) => byPid.get(pid) ?? []);
}

/** Everything a session started that runs under it now, each process before its parent. */
export function sessionDescendants(
  rows: readonly StartedProc[],
  sessionPid: number,
  dashPid: number,
): StartedProc[] {
  const started = rows.filter((r) => r.ppid === sessionPid && r.pid !== sessionPid);
  return childrenFirst(
    rows,
    started.map((r) => r.pid),
    dashPid,
  );
}

/** What stopping `pid`, a direct child of a session, ends: it and everything under it, each
 *  process before its parent. `gone` when nothing has the pid. Otherwise why nothing may be
 *  signalled: the session is Claude Code's to end, and a pid from an older listing may be
 *  another process by now. */
export function stopTargets(
  rows: readonly StartedProc[],
  sessionPid: number,
  pid: number,
  dashPid: number,
): StartedProc[] | 'gone' | 'not-the-sessions' | 'runs-dash' {
  const row = rows.find((r) => r.pid === pid);
  if (!row) return 'gone';
  if (row.ppid !== sessionPid || pid === sessionPid) return 'not-the-sessions';
  const targets = childrenFirst(rows, [pid], dashPid);
  return targets.length > 0 ? targets : 'runs-dash';
}

/** Which of `before` still run in a later listing, with what they started since, each process
 *  before its parent. Not by parent: a process whose parent ended moves to pid 1. */
export function survivors(
  before: readonly StartedProc[],
  rowsAfter: readonly StartedProc[],
  dashPid: number,
): StartedProc[] {
  const after = new Map(rowsAfter.map((r) => [r.pid, r]));
  const alive = before.filter(({ pid, startedAt }) => {
    const now = after.get(pid);
    // Linux works the start time out from the boot time, which can shift by a second.
    return now !== undefined && Math.abs(now.startedAt - startedAt) <= 1_000;
  });
  return childrenFirst(
    rowsAfter,
    alive.map((r) => r.pid),
    dashPid,
  );
}
