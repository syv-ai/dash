/** Process-tree memory from one `ps -A -o pid=,ppid=,rss=[,args=]` listing;
 *  pure, so SystemHealthService's sampling stays a thin shell. */

export interface ProcRow {
  pid: number;
  ppid: number;
  /** Resident set size in KiB, as `ps` prints it. */
  rssKb: number;
  /** The command line, when the listing asked for `args=` (the dev memory log). */
  command?: string;
}

/** Parse `ps -A -o pid=,ppid=,rss=[,args=]` output. Lines that don't start
 *  with three whole numbers are skipped; the rest of a line is its command. */
export function parsePs(stdout: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^(\d+)\s+(\d+)\s+(\d+)(?:\s+(\S.*))?$/.exec(line.trim());
    if (!m) continue;
    const pid = Number(m[1]);
    if (pid <= 0) continue;
    const row: ProcRow = { pid, ppid: Number(m[2]), rssKb: Number(m[3]) };
    if (m[4]) row.command = m[4];
    rows.push(row);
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

function childIndex(rows: readonly ProcRow[]): Map<number, number[]> {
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
export function subtreePids(rows: readonly ProcRow[], rootPids: Iterable<number>): Set<number> {
  const children = childIndex(rows);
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
