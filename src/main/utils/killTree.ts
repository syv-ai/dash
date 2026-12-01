import { execFile, type ChildProcess } from 'child_process';

/**
 * Windows' tree kill. A CLI there often runs under cmd.exe (a `.cmd` shim)
 * or spawns its own children (git's hooks, az's Python), and ending the
 * root alone leaves those running. `/T` walks the tree while its root is
 * still alive to name it; `/F` because a console process has no SIGTERM.
 */
function taskkill(pid: number, done: (failed: boolean) => void): void {
  execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, (err) =>
    done(err !== null),
  );
}

/**
 * End a child: on Windows the child and every process under it
 * (`taskkill /T /F`), elsewhere the child alone (`child.kill`). A child that
 * has already exited is left alone, as its pid may now name another process.
 */
export function killTree(
  child: Pick<ChildProcess, 'pid' | 'kill' | 'exitCode' | 'signalCode'>,
): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid !== undefined) {
    // Failing means the tree is gone already, or taskkill is: then end the root at least.
    taskkill(child.pid, (failed) => {
      if (failed) child.kill();
    });
    return;
  }
  child.kill();
}

/**
 * End a process Dash didn't start, by pid: on Windows it and every process
 * under it, elsewhere the process alone (SIGTERM). Resolves with why it
 * failed, or null.
 */
export function killPidTree(pid: number): Promise<string | null> {
  if (process.platform === 'win32') {
    return new Promise((resolve) =>
      taskkill(pid, (failed) => resolve(failed ? `taskkill couldn't end PID ${pid}` : null)),
    );
  }
  try {
    process.kill(pid, 'SIGTERM');
    return Promise.resolve(null);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // Gone already is what a stop wants.
    if (code === 'ESRCH') return Promise.resolve(null);
    return Promise.resolve(`couldn't signal PID ${pid}: ${code}`);
  }
}
