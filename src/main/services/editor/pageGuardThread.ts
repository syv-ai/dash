import { parentPort, workerData } from 'worker_threads';
// Relative: main's path aliases aren't installed in a thread of its own.
import { BEAT_MS, BEATS, ENDED, stallMeter } from './pageGuardBeat';

/*
 * `PageGuard`'s thread: ends the pages' processes when main's beat stops. A
 * thread, as main is what stalls. Main names the processes, once at the start
 * and again at each change.
 */

function end(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Gone already.
  }
}

const shared = workerData as Int32Array;
let pids: readonly number[] = [];
parentPort!.on('message', (running: readonly number[]) => {
  pids = running;
});
const isStalled = stallMeter();
setInterval(() => {
  if (!isStalled(Atomics.load(shared, BEATS)) || pids.length === 0) return;
  // Told before the act: main may be back between the two.
  Atomics.store(shared, ENDED, 1);
  pids.forEach(end);
  pids = [];
}, BEAT_MS);
