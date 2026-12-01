import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

// Custom zsh prompt via ZDOTDIR: the generated rc files chain back to the
// user's $HOME dotfiles, restore ZDOTDIR, and layer Dash's prompt last.

const SHELL_ZSHENV = `\
# Save our ZDOTDIR so .zshrc can find prompt.zsh
export __DASH_ZDOTDIR="\${ZDOTDIR}"
# Source user's .zshenv from HOME
[[ -f "$HOME/.zshenv" ]] && source "$HOME/.zshenv"
# Keep ZDOTDIR as our dir so zsh loads .zshrc etc. from here
ZDOTDIR="\${__DASH_ZDOTDIR}"
`;

const SHELL_ZPROFILE = `\
[[ -f "$HOME/.zprofile" ]] && source "$HOME/.zprofile"
`;

const SHELL_ZSHRC = `\
# Restore ZDOTDIR to HOME so user config loads normally
ZDOTDIR="$HOME"
[[ -f "$HOME/.zshrc" ]] && source "$HOME/.zshrc"
# Per-task history: set after the user's config (and /etc/zshrc, which sets
# HISTFILE unconditionally) so it wins. zsh loads the file after the rc files.
[[ -n "$DASH_HISTFILE" ]] && HISTFILE="$DASH_HISTFILE"
# Apply our prompt after user config
source "\${__DASH_ZDOTDIR}/prompt.zsh"
`;

const SHELL_ZLOGIN = `\
[[ -f "$HOME/.zlogin" ]] && source "$HOME/.zlogin"
`;

const SHELL_PROMPT = `\
# Dash minimal prompt — the cwd's folder name on its own line, then \`$\` on the
# next line so the command input gets a full line (reads well even in a narrow
# terminal). ANSI 16 colors, themed by xterm.js. %1~ is the trailing path
# component, re-expanded by zsh on every prompt, so no precmd hook is needed.

# Prevent venv from prepending (name) to the prompt.
export VIRTUAL_ENV_DISABLE_PROMPT=1

PROMPT="%F{12}%1~%f
$ "
RPROMPT=""
`;

/** A shell and its arguments. `verbatim`: the arguments are a raw Windows
 *  command line, passed on unquoted; `ptyArgs` is that line whole for
 *  node-pty, which takes a string as one, else the same `args`. */
export interface CommandShell {
  file: string;
  args: string[];
  verbatim: boolean;
  ptyArgs: string[] | string;
}

/**
 * How to run one command line in the user's shell: a login `$SHELL -lc` on
 * POSIX, so it sees the PATH their terminal does, and cmd.exe on Windows.
 * Not PowerShell: 5.1, the one every Windows has, rejects `&&`, and its
 * default execution policy blocks the `.ps1` shims npm and pnpm install.
 * `/s /c "…"` makes cmd strip only the outer quotes, so the line reaches it
 * as written; Node's own quoting would escape its inner quotes.
 */
export function commandShell(command: string): CommandShell {
  if (process.platform === 'win32') {
    const args = ['/d', '/s', '/c', `"${command}"`];
    return {
      file: process.env.ComSpec || 'cmd.exe',
      args,
      verbatim: true,
      ptyArgs: args.join(' '),
    };
  }
  const args = ['-lc', command];
  return { file: process.env.SHELL || '/bin/sh', args, verbatim: false, ptyArgs: args };
}

let shellConfigDir: string | null = null;

/** Write Dash's zsh config dir (userData/shell) when changed and return it, for ZDOTDIR. */
export function ensureShellConfig(): string {
  if (shellConfigDir) return shellConfigDir;

  const dir = path.join(app.getPath('userData'), 'shell');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const files: Record<string, string> = {
    '.zshenv': SHELL_ZSHENV,
    '.zprofile': SHELL_ZPROFILE,
    '.zshrc': SHELL_ZSHRC,
    '.zlogin': SHELL_ZLOGIN,
    'prompt.zsh': SHELL_PROMPT,
  };

  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : null;
    if (existing !== content) {
      fs.writeFileSync(filePath, content);
    }
  }

  shellConfigDir = dir;
  return dir;
}

/** One shell-history file per task, under userData/shell-history. */
function shellHistoryFile(taskId: string): string {
  const safe = taskId.replace(/[^A-Za-z0-9_-]/g, '_');
  return path.join(app.getPath('userData'), 'shell-history', safe);
}

/** The history file for a task's drawer shells; creates its directory, which the shell won't. */
export function shellHistoryPath(taskId: string): string {
  const file = shellHistoryFile(taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

/** Drop a deleted task's shell history. */
export function removeShellHistory(taskId: string): void {
  fs.rmSync(shellHistoryFile(taskId), { force: true });
}
