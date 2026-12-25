/** The machine's processes, from one `ps`. */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';
import { parsePs, type ProcRow } from './processTree';

const execFileAsync = promisify(execFile);

const LIST_TIMEOUT_MS = 5_000;

/** What `parsePs` reads. macOS's `ps` has no `sid`, and fails on a column it doesn't know. */
const columns = (): string =>
  `pid=,ppid=,pgid=,${process.platform === 'linux' ? 'sid=,' : ''}stat=,rss=,lstart=,args=`;

/** Every process that runs. Rejects when `ps` fails, as on Windows, which has none. */
export async function listProcesses(): Promise<ProcRow[]> {
  const { LC_ALL, LC_CTYPE, ...env } = process.env;
  const characters = LC_ALL || LC_CTYPE;
  const { stdout } = await execFileAsync('ps', ['-A', '-o', columns()], {
    // `lstart` prints a local time in the user's language. Only that is changed: in the C
    // locale macOS prints a command's letters beyond ASCII as escapes.
    env: { ...env, ...(characters && { LC_CTYPE: characters }), LC_TIME: 'C', TZ: 'UTC' },
    timeout: LIST_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return parsePs(String(stdout));
}

/** Every process that runs, to signal by: read once more when the first read fails, and
 *  refused when it isn't whole. */
export async function listProcessesToSignal(): Promise<ProcRow[]> {
  let cause: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await listProcesses();
      // A listing without the process that asked for it isn't whole.
      if (rows.some((r) => r.pid === process.pid)) return rows;
      console.info('[SystemHealth] ps listed no Dash');
    } catch (err) {
      caught('systemHealth.listProcesses', err, 'ps failed');
      cause = err;
    }
  }
  throw new IpcError('Dash could not list the processes; try again', 'UNAVAILABLE', { cause });
}
