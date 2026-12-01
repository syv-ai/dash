import { execFileSync } from 'child_process';
import * as os from 'os';

/** What Dash takes from the login shell's environment. */
export interface LoginShellEnv {
  PATH?: string;
  VISUAL?: string;
}

const MARK = '__DASH_ENV__';
// Not EDITOR: it is most often a terminal editor (vim), which a GUI spawn
// can't run, while VISUAL names the full-screen or GUI one.
const TAKEN = ['PATH', 'VISUAL'] as const;

function userShell(): string | null {
  if (process.env.SHELL) return process.env.SHELL;
  try {
    return os.userInfo().shell;
  } catch {
    return null;
  }
}

/**
 * Whether Dash keeps its environment as given. A launch from a terminal
 * (`TERM` set) already has the user's shell's, possibly more (a venv,
 * direnv, a project's bin), so its PATH must win; launchd and a desktop's
 * launcher set no `TERM`. `DASH_SKIP_SHELL_ENV=1` asks for the same where a
 * caller's PATH must win without a terminal (the smoke and perf fixtures).
 * Not `SHLVL`: the AppImage's AppRun is a bash script, so every Linux launch
 * has it. Not a TTY: a launch from a script pipes its output.
 */
function keepsOwnEnv(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.TERM) || env.DASH_SKIP_SHELL_ENV === '1';
}

const singleQuoted = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * PATH and VISUAL as the user's login shell sets them up, or null
 * when it can't be read. A GUI launch inherits only launchd's or the desktop
 * session's environment, not the one the profile builds (Homebrew, nvm,
 * ~/.local/bin, the editor). It runs interactive too, as many profiles set
 * PATH only in the rc file. Electron's own Node prints the environment as
 * JSON between markers (as VS Code reads it), so no shell's syntax matters and
 * whatever the profile prints is skipped. SIGKILL, because an interactive
 * bash or zsh ignores SIGTERM and the timeout would never end it.
 * Synchronous, since PATH must be whole before any other module loads.
 */
export function loginShellEnv(
  shell: string | null = userShell(),
  node: string = process.execPath,
): LoginShellEnv | null {
  if (!shell) return null;
  const script = `"${MARK}"+JSON.stringify(process.env)+"${MARK}"`;
  try {
    const out = execFileSync(
      shell,
      ['-i', '-l', '-c', `${singleQuoted(node)} -p ${singleQuoted(script)}`],
      {
        encoding: 'utf-8',
        timeout: 3000,
        killSignal: 'SIGKILL',
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      },
    );
    const [, json] = out.split(MARK);
    if (!json) return null;
    const env = JSON.parse(json) as Record<string, unknown>;
    const taken: LoginShellEnv = {};
    for (const key of TAKEN) {
      const value = env[key];
      if (typeof value === 'string' && value) taken[key] = value;
    }
    return taken;
  } catch {
    return null;
  }
}

/**
 * The PATH, and VISUAL where `env` has none, Dash runs with. Only a GUI
 * launch reads the login shell; VS Code likewise skips the read for a launch
 * from its CLI and has its own skip variable (VSCODE_SKIP_RESOLVING_SHELL_ENV).
 * A launch from a terminal already has the shell's PATH and editor. A GUI
 * launch puts the shell's PATH first, so Homebrew's or nvm's tools beat the
 * system's; `additions` go last.
 */
export function launchEnv(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  additions: readonly string[],
  readShell: () => LoginShellEnv | null = () => loginShellEnv(),
): { PATH: string; VISUAL?: string } {
  const shellEnv = platform === 'win32' || keepsOwnEnv(env) ? null : readShell();
  const sep = platform === 'win32' ? ';' : ':';
  const PATH = [
    ...new Set([
      ...(shellEnv?.PATH?.split(sep) ?? []),
      ...(env.PATH ?? '').split(sep),
      ...additions,
    ]),
  ]
    .filter(Boolean)
    .join(sep);
  const VISUAL = env.VISUAL || shellEnv?.VISUAL;
  return VISUAL ? { PATH, VISUAL } : { PATH };
}
