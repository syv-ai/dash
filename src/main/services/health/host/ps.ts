/** The machine's processes, from one `ps`: macOS and Linux. */
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { ProcRow } from './types';

const execFileAsync = promisify(execFile);

const LIST_TIMEOUT_MS = 5_000;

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

/** Every process that runs. `withSid` asks for the kernel session's id: macOS's `ps` has no such
 *  column, and fails on one it doesn't know. */
export async function listByPs({ withSid }: { withSid: boolean }): Promise<ProcRow[]> {
  const { LC_ALL, LC_CTYPE, ...env } = process.env;
  const characters = LC_ALL || LC_CTYPE;
  const columns = `pid=,ppid=,pgid=,${withSid ? 'sid=,' : ''}stat=,rss=,lstart=,args=`;
  const { stdout } = await execFileAsync('ps', ['-A', '-o', columns], {
    // `lstart` prints a local time in the user's language. Only that is changed: in the C
    // locale macOS prints a command's letters beyond ASCII as escapes.
    env: { ...env, ...(characters && { LC_CTYPE: characters }), LC_TIME: 'C', TZ: 'UTC' },
    timeout: LIST_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return parsePs(String(stdout));
}

/** Each row's RSS in bytes: the memory map where no footprint is to be had. */
export function rssBytes(rows: readonly ProcRow[]): Map<number, number> {
  return new Map(rows.map((r) => [r.pid, r.rssKb * 1024]));
}
