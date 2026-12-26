import type { WebContents } from 'electron';
import { stripHostTerminalEnv } from '@main/services/claude';
import { getWorktreePortEnv } from '@main/services/ports';
import { ptyTaskId } from '@shared/ptyIds';
import { ptyRegistry, type PtyExit } from './PtyRegistry';
import { ensureShellConfig, shellHistoryPath } from './ptyShellConfig';

/**
 * Open an interactive shell at `id`, or re-adopt the live one there (a
 * reloaded page), with what its mirror shows.
 */
export async function startPty(options: {
  id: string;
  cwd: string;
  cols: number;
  rows: number;
  sender?: WebContents;
}): Promise<{ reattached: boolean; isDirectSpawn: boolean; serializedState?: string }> {
  const owner = options.sender ?? null;
  const adopted = await ptyRegistry.adopt(options.id, owner, { withState: true });
  if (adopted) {
    return {
      reattached: true,
      isDirectSpawn: adopted.attached,
      serializedState: adopted.serializedState,
    };
  }

  // The task id lets listForTask find this PTY without prefix matching, and
  // gives the shell the task's history file.
  const shellTaskId = ptyTaskId(options.id) ?? options.id;

  const isWin = process.platform === 'win32';
  const shell = isWin ? 'powershell.exe' : process.env.SHELL || '/bin/bash';
  // Interactive, NOT login. The login files (.zprofile/.zlogin) add ~0.5s to
  // every fresh shell's first paint, and their main payload — PATH — is already
  // merged into process.env by fixPath() at boot (which runs `zsh -ilc`), so the
  // spawned shell inherits it. Skipping login trims the startup without losing PATH.
  const args = isWin ? ['-NoLogo'] : ['-i'];

  const env = commandEnv();

  if (!isWin) {
    // Enable macOS zsh OSC 7 cwd reporting (sources /etc/zshrc_Apple_Terminal)
    if (process.platform === 'darwin') {
      env.TERM_PROGRAM = 'Apple_Terminal';
    }

    // Inject custom prompt for zsh via ZDOTDIR
    if (shell.endsWith('/zsh') || shell === 'zsh') {
      env.ZDOTDIR = ensureShellConfig();
    }

    // Per-task command history. zsh picks DASH_HISTFILE up at the end of the
    // Dash rc wrapper; bash honours HISTFILE from the environment unless the
    // user's .bashrc overrides it.
    const historyFile = shellHistoryPath(shellTaskId);
    env.DASH_HISTFILE = historyFile;
    if (shell.endsWith('/bash') || shell === 'bash') env.HISTFILE = historyFile;
  }

  // The task's port env, as for its session: the drawer shares its worktree.
  // No RESERVED_ENV_KEYS guard: the allocator's allowlist already excludes them.
  Object.assign(env, getWorktreePortEnv(options.cwd));

  ptyRegistry.spawn({
    id: options.id,
    kind: 'shell',
    file: shell,
    args,
    cwd: options.cwd,
    cols: options.cols,
    rows: options.rows,
    env,
    owner,
    taskId: shellTaskId,
  });
  return { reattached: false, isDirectSpawn: false };
}

/**
 * Run a command in a PTY at `id` (a service in its drawer tab, a project
 * generator, an account's sign-in), or re-adopt the live one there.
 */
export async function startCommandPty(options: {
  id: string;
  kind: 'service' | 'scaffold' | 'signIn';
  command: string;
  /** A string is the raw Windows command line, which node-pty passes on unquoted. */
  args: string[] | string;
  cwd: string;
  cols: number;
  rows: number;
  env?: Record<string, string>;
  owner: WebContents | null;
  taskId?: string | null;
  featureId?: string | null;
  /** Only when the process exits on its own: a kill removes the record first. */
  onExit?: (info: PtyExit, owner: WebContents | null) => void;
}): Promise<{ reattached: boolean }> {
  if (await ptyRegistry.adopt(options.id, options.owner)) return { reattached: true };
  ptyRegistry.spawn({
    id: options.id,
    kind: options.kind,
    file: options.command,
    args: options.args,
    cwd: options.cwd,
    cols: options.cols,
    rows: options.rows,
    env: { ...commandEnv(), ...options.env },
    owner: options.owner,
    taskId: options.taskId,
    featureId: options.featureId,
    hooks: { onExit: options.onExit },
  });
  return { reattached: false };
}

/**
 * Dash's env for a process it runs in a terminal: without the identity of the
 * terminal Dash was launched from (dev only), so the child doesn't boot that
 * terminal's shell integration and report itself as one of its sessions, and
 * without Electron's own flags.
 */
function commandEnv(): Record<string, string> {
  const env = stripHostTerminalEnv({ ...process.env });
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  return env as Record<string, string>;
}
