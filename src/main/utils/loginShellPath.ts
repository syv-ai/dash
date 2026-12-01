import { execFileSync } from 'child_process';
import * as os from 'os';

function userShell(): string | null {
  if (process.env.SHELL) return process.env.SHELL;
  try {
    return os.userInfo().shell;
  } catch {
    return null;
  }
}

/**
 * The PATH the user's login shell sets up, or null when it can't be read.
 * A GUI launch inherits only launchd's or the desktop session's PATH, not the
 * one the user's shell profile builds (Homebrew, nvm, ~/.local/bin). It runs
 * interactive too, as many profiles set PATH only in the rc file; `env`
 * prints PATH the same way in every shell (fish's `echo $PATH` uses spaces),
 * and the last `PATH=` line skips whatever the profile itself prints.
 * Synchronous, since PATH must be whole before any other module loads.
 */
export function loginShellPath(shell: string | null = userShell()): string | null {
  if (!shell) return null;
  try {
    const out = execFileSync(shell, ['-i', '-l', '-c', 'env'], {
      encoding: 'utf-8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const line = out
      .split('\n')
      .filter((l) => l.startsWith('PATH='))
      .pop();
    return line?.slice('PATH='.length).trim() || null;
  } catch {
    return null;
  }
}
