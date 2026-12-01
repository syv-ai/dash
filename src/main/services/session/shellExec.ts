import { spawn } from 'child_process';
import { stripHostTerminalEnv } from '@main/services/claude';
import { killTree } from '@main/utils/killTree';
import { commandShell } from './ptyShellConfig';

/** How long a stop command may run before it is ended as hung. */
const EXEC_TIMEOUT_MS = 60_000;

/** Run a short-lived command (a service's stop command) via the user's shell; never rejects. */
export function execViaShell(
  command: string,
  cwd: string,
): Promise<{ code: number; stderrTail: string }> {
  return new Promise((resolve) => {
    const shell = commandShell(command);
    // A login shell sources the user's rc files, so it would boot the host
    // terminal's shell integration off inherited env (see hostTerminalEnv).
    // stdout is ignored: an unread pipe fills and stalls a chatty command.
    const child = spawn(shell.file, shell.args, {
      cwd,
      env: stripHostTerminalEnv(process.env),
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: shell.verbatim,
    });
    // Answers at once rather than on `close`: a grandchild still holding
    // stderr would keep `close` from ever firing. The tree, as on Windows the
    // command runs under cmd.exe.
    const timer = setTimeout(() => {
      killTree(child);
      resolve({ code: 1, stderrTail: `Timed out after ${EXEC_TIMEOUT_MS / 1000} s` });
    }, EXEC_TIMEOUT_MS);
    let stderr = '';
    child.stderr.on('data', (c) => {
      stderr = (stderr + String(c)).slice(-400);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stderrTail: String(err.message) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stderrTail: stderr.trim() });
    });
  });
}
