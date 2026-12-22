/** Ending the processes a task's session started: the one place Dash signals a process
 *  it didn't start itself, so every doubt here means it signals nothing and throws. */
import { IpcError } from '@main/utils/errors';
import { listProcessesToSignal } from './processListing';
import { stillRunning, type ProcRow } from './processTree';
import { isClaudesOwn } from './taskOwnership';

/** What a process asked to end gets before it is killed, as a terminal's does (`gracefulKillProc`). */
const TERM_GRACE_MS = 3_000;
/** How long a killed one may take to go. */
const KILL_GRACE_MS = 1_000;
const POLL_MS = 250;

/** Signals each process; one that is gone, or another user's (a `sudo`), is passed over. */
function signalAll(processes: readonly ProcRow[], signal: NodeJS.Signals): void {
  for (const { pid, command } of processes) {
    // A process keeps its pid and start time when it turns into another program.
    if (isClaudesOwn(command)) continue;
    try {
      process.kill(pid, signal);
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code !== 'ESRCH') console.warn(`[SystemHealth] could not end ${pid}: ${code}`);
    }
  }
}

/** Waits up to `ms` for all of them to end; those that still run, as last listed. */
async function outlasting(processes: readonly ProcRow[], ms: number): Promise<ProcRow[]> {
  const deadline = Date.now() + ms;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    // By the listing: on Linux `kill(pid, 0)` also finds a zombie, which has ended.
    const left = stillRunning(processes, await listProcessesToSignal());
    if (left.length === 0 || Date.now() >= deadline) return left;
  }
}

/** Ends `processes`, just listed, in their order: SIGTERM, then SIGKILL to those still there
 *  after the grace. Throws when one may still run after that. */
export async function endProcesses(processes: readonly ProcRow[]): Promise<void> {
  signalAll(processes, 'SIGTERM');
  const stubborn = await outlasting(processes, TERM_GRACE_MS);
  if (stubborn.length === 0) return;
  signalAll(stubborn, 'SIGKILL');
  const left = await outlasting(stubborn, KILL_GRACE_MS);
  if (left.length === 0) return;
  throw new IpcError(
    `Still running after Dash tried to end it: pid ${left.map((p) => p.pid).join(', ')}`,
    'UNAVAILABLE',
  );
}
