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
export function killTree(child: Killable): void {
  void endTree(child);
}

type Killable = Pick<ChildProcess, 'pid' | 'kill' | 'exitCode' | 'signalCode'>;

/** `killTree`, resolving once the kill has been sent. */
function endTree(child: Killable): Promise<void> {
  const { pid } = child;
  if (hasExited(child)) return Promise.resolve();
  if (process.platform === 'win32' && pid !== undefined) {
    // Failing means the tree is gone already, or taskkill is: then end the root at least.
    return new Promise((resolve) =>
      taskkill(pid, (failed) => {
        if (failed) child.kill();
        resolve();
      }),
    );
  }
  child.kill();
  return Promise.resolve();
}

const hasExited = (child: Pick<ChildProcess, 'exitCode' | 'signalCode'>) =>
  child.exitCode !== null || child.signalCode !== null;

/** Each signal a group gets, and how long it has to end before the next. */
const GROUP_ENDING: readonly [NodeJS.Signals, number][] = [
  // First what ^C sends in a terminal: pre-commit and lint-staged put the edits
  // they set aside back on it, and are cut short of that by a SIGTERM.
  ['SIGINT', 5_000],
  // A shell's `&` children ignore SIGINT.
  ['SIGTERM', 3_000],
  ['SIGKILL', 1_000],
];
const GROUP_POLL_MS = 50;

/** Whether `signal` (0 only asks) reached a process of the group. */
function signalGroup(pgid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pgid, signal);
  } catch {
    return false;
  }
}

/** Spawn options that put a child in a process group of its own, which `endGroup` ends.
 *  Not on Windows, where `detached` opens a console window and taskkill needs no group. */
export const inOwnGroup = () => ({ detached: process.platform !== 'win32' });

/**
 * End a child spawned `inOwnGroup` and every process it started, but for one
 * that left the group on purpose (a daemon, `setsid`); on Windows, the tree
 * under it. Its output is then let go, as a process that is left may hold the
 * pipes and keep `close` from coming. On a child that has already exited only
 * the output is let go: its pid may name another group now, and what it left
 * running it left on purpose.
 */
export async function endGroup(child: ChildProcess): Promise<void> {
  if (process.platform === 'win32') await endTree(child);
  else if (child.pid !== undefined && !hasExited(child)) await endLiveGroup(child.pid);
  child.stdout?.destroy();
  child.stderr?.destroy();
}

async function endLiveGroup(pgid: number): Promise<void> {
  for (const [signal, grace] of GROUP_ENDING) {
    if (!signalGroup(pgid, signal)) return;
    const deadline = Date.now() + grace;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, GROUP_POLL_MS));
      if (!signalGroup(pgid, 0)) return;
    }
  }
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
