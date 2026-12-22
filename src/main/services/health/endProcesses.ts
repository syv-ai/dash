/** Ending the processes a task's session started: the one place Dash signals a process
 *  it didn't start itself, so every doubt here means it signals nothing and throws. */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { IpcError } from '@main/utils/errors';
import { parsePsStarts, survivors, type StartedProc } from './processTree';

const execFileAsync = promisify(execFile);

const LIST_TIMEOUT_MS = 5_000;
/** What a process asked to end gets before it is killed, as a terminal's does (`gracefulKillProc`). */
const TERM_GRACE_MS = 3_000;
/** How long a killed one may take to go. */
const KILL_GRACE_MS = 1_000;
const POLL_MS = 100;

/** Every process with when it started, read once more when the first read fails. */
export async function listStartedProcesses(): Promise<StartedProc[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { stdout } = await execFileAsync(
        'ps',
        ['-A', '-o', 'pid=,ppid=,lstart=,args='],
        // `lstart` prints a local time in the user's language.
        {
          env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
          timeout: LIST_TIMEOUT_MS,
          maxBuffer: 16 * 1024 * 1024,
        },
      );
      const rows = parsePsStarts(String(stdout));
      // A listing without the process that asked for it isn't whole.
      if (rows.some((r) => r.pid === process.pid)) return rows;
      console.warn('[SystemHealth] ps listed no Dash');
    } catch (err) {
      console.warn('[SystemHealth] ps failed:', err);
    }
  }
  throw new IpcError('Dash could not list the processes; try again', 'UNAVAILABLE');
}

/** Signals each process; one that is gone, or another user's (a `sudo`), is passed over. */
function signalAll(processes: readonly StartedProc[], signal: NodeJS.Signals): void {
  for (const { pid } of processes) {
    try {
      process.kill(pid, signal);
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code !== 'ESRCH') console.warn(`[SystemHealth] could not end ${pid}: ${code}`);
    }
  }
}

function isRunning({ pid }: StartedProc): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it runs, as another user.
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Waits up to `ms` for all of them to end; false when one still runs. */
async function haveEnded(processes: readonly StartedProc[], ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (processes.some(isRunning)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return true;
}

/** Ends `processes`, just listed: SIGTERM, then SIGKILL to those still there after the grace.
 *  Throws when one may still run after that. */
export async function endProcesses(processes: readonly StartedProc[]): Promise<void> {
  signalAll(processes, 'SIGTERM');
  if (await haveEnded(processes, TERM_GRACE_MS)) return;
  // A fresh listing: a pid freed during the grace may be another process by now.
  const left = survivors(processes, await listStartedProcesses(), process.pid);
  signalAll(left, 'SIGKILL');
  if (await haveEnded(left, KILL_GRACE_MS)) return;
  const pids = left.filter(isRunning).map((p) => p.pid);
  if (pids.length === 0) return;
  throw new IpcError(
    `Still running after Dash tried to end it: pid ${pids.join(', ')}`,
    'UNAVAILABLE',
  );
}
