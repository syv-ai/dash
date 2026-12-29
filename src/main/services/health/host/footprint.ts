/** How much memory macOS says a process holds. */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { caught } from '@shared/caught';
import { untold } from '../untold';
import { SYSTEM_PERL } from './perl';
import { rssBytes } from './ps';
import type { ProcRow } from './types';

const execFileAsync = promisify(execFile);

const READ_TIMEOUT_MS = 5_000;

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

const footprintsUntold = untold();

/** Physical footprint per pid (macOS), or null when it can't be read (no
 *  Perl, say): the sample then falls back to RSS. */
export async function readFootprints(pids: Iterable<number>): Promise<Map<number, number> | null> {
  try {
    const { stdout } = await execFileAsync(
      SYSTEM_PERL,
      ['-e', FOOTPRINT_PERL, ...[...pids].map(String)],
      {
        timeout: READ_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
    );
    const footprints = parseFootprints(String(stdout));
    return footprints.size > 0 ? footprints : null;
  } catch (err) {
    if (footprintsUntold(err)) caught('systemHealth.footprints', err, 'using RSS');
    return null;
  }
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
