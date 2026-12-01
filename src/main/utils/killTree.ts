import { execFile, type ChildProcess } from 'child_process';

/**
 * Windows' tree kill. A CLI there often runs under cmd.exe (a `.cmd` shim)
 * or spawns its own children (git's hooks, az's Python), and ending the
 * root alone leaves those running. `/T` walks the tree while its root is
 * still alive to name it; `/F` because a console process has no SIGTERM.
 */
function taskkill(pid: number, onFailed: () => void): void {
  execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, (err) => {
    if (err) onFailed();
  });
}

/** End a child and everything it started: `taskkill /T /F` on Windows, `child.kill` elsewhere. */
export function killTree(child: Pick<ChildProcess, 'pid' | 'kill'>): void {
  if (process.platform === 'win32' && child.pid !== undefined) {
    // Failing means the tree is gone already, or taskkill is: then end the root at least.
    taskkill(child.pid, () => child.kill());
    return;
  }
  child.kill();
}

/** End a process Dash didn't start, by pid, as `killTree` does a child; best effort. */
export function killPidTree(pid: number): void {
  if (process.platform === 'win32') {
    taskkill(pid, () => {});
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Already gone, or not ours to signal.
  }
}
