/** What `win32Helper.ts` prints, as rows. */
import type { ProcRow } from './types';

/** From 1601, where Windows counts from, to 1970. */
const EPOCH_MS = 11_644_473_600_000;
const TICKS_PER_MS = 10_000;

/** Parse the helper's lines: pid, parent's pid, start (100 ns since 1601), private bytes, working
 *  set and command line, a tab between. Anything else is skipped. */
export function parseWin32Rows(lines: readonly string[]): ProcRow[] {
  const rows = lines.flatMap((line): ProcRow[] => {
    const m = /^\uFEFF?(\d+)\t(\d+)\t(\d+)\t(\d+)\t(\d+)\t(.*)$/s.exec(line);
    if (!m || m[1] === '0') return [];
    return [
      {
        pid: Number(m[1]),
        ppid: Number(m[2]),
        startedAt: Number(m[3]) / TICKS_PER_MS - EPOCH_MS,
        isStartExact: true,
        privateBytes: Number(m[4]),
        rssKb: Number(m[5]) / 1024,
        // Windows has no kernel session to leave: a process is in its starter's.
        leadsSession: false,
        command: m[6]!.trimEnd(),
      },
    ];
  });
  return withLivingParents(rows).map((r) => ({ ...r, startedAt: Math.round(r.startedAt) }));
}

/** The pids the helper says have no window: `<pid>\t0`. */
export const parseWindowless = (lines: readonly string[]): Set<number> =>
  new Set(lines.flatMap((line) => /^\uFEFF?(\d+)\t0$/.exec(line)?.[1] ?? []).map(Number));

/** A Windows process names its parent's pid for good, and once that one has ended the pid can be
 *  any process's: only one that started before it is its parent. */
function withLivingParents(rows: readonly ProcRow[]): ProcRow[] {
  const startOf = new Map(rows.map((r) => [r.pid, r.startedAt]));
  return rows.map((r) => {
    const parentStart = startOf.get(r.ppid);
    const isParent = r.ppid !== r.pid && parentStart !== undefined && parentStart <= r.startedAt;
    return isParent || r.ppid === 0 ? r : { ...r, ppid: 0, orphanOf: r.ppid };
  });
}
