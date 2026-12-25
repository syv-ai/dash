import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import { caught } from '@shared/caught';
import { writeFileAtomic } from './atomicWrite';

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

/** The login shell's command line and options, run from `env`. */
function shellCommand(shell: string, node: string, env: NodeJS.ProcessEnv) {
  const script = `"${MARK}"+JSON.stringify(process.env)+"${MARK}"`;
  return {
    args: ['-i', '-l', '-c', `${singleQuoted(node)} -p ${singleQuoted(script)}`],
    options: {
      encoding: 'utf-8' as const,
      timeout: 3000,
      killSignal: 'SIGKILL' as const,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    },
  };
}

/** What Dash takes from the shell's printed environment; null when it printed none. */
function takenFrom(out: string): LoginShellEnv | null {
  const [, json] = out.split(MARK);
  if (!json) return null;
  const env = JSON.parse(json) as Record<string, unknown>;
  const taken: LoginShellEnv = {};
  for (const key of TAKEN) {
    const value = env[key];
    if (typeof value === 'string' && value) taken[key] = value;
  }
  return taken;
}

/**
 * PATH and VISUAL as the user's login shell sets them up, or null
 * when it can't be read. A GUI launch inherits only launchd's or the desktop
 * session's environment, not the one the profile builds (Homebrew, nvm,
 * ~/.local/bin, the editor). It runs interactive too, as many profiles set
 * PATH only in the rc file. Electron's own Node prints the environment as
 * JSON between markers (as VS Code reads it), so no shell's syntax matters and
 * whatever the profile prints is skipped. SIGKILL, because an interactive
 * bash or zsh ignores SIGTERM and the timeout would never end it.
 * Synchronous, for a first launch, which has no earlier read to start on.
 */
export function loginShellEnv(
  shell: string | null = userShell(),
  node: string = process.execPath,
  env: NodeJS.ProcessEnv = process.env,
): LoginShellEnv | null {
  if (!shell) return null;
  const { args, options } = shellCommand(shell, node, env);
  try {
    return takenFrom(
      execFileSync(shell, args, { ...options, stdio: ['ignore', 'pipe', 'ignore'] }),
    );
  } catch {
    return null;
  }
}

/** `loginShellEnv`, off the thread: what every launch after the first reads. */
export function loginShellEnvAsync(
  shell: string | null = userShell(),
  node: string = process.execPath,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoginShellEnv | null> {
  if (!shell) return Promise.resolve(null);
  const { args, options } = shellCommand(shell, node, env);
  return new Promise((resolve) => {
    const child = execFile(shell, args, options, (error, stdout) => {
      try {
        resolve(error ? null : takenFrom(stdout));
      } catch {
        resolve(null);
      }
    });
    child.stdin?.end();
  });
}

/**
 * The PATH, and VISUAL where `env` has none, Dash runs with. A GUI launch
 * puts the login shell's PATH first, so Homebrew's or nvm's tools beat the
 * system's; `additions` go last.
 */
function launchEnv(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  additions: readonly string[],
  shellEnv: LoginShellEnv | null,
): { PATH: string; VISUAL?: string } {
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

/** The last launch's login-shell read, kept between launches. */
export interface ShellEnvStore {
  load(): LoginShellEnv | null;
  save(shellEnv: LoginShellEnv): void;
}

/** A `ShellEnvStore` in `file`; a missing or unreadable file holds nothing. */
export function shellEnvFile(file: string): ShellEnvStore {
  return {
    load() {
      try {
        const stored = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>;
        const loaded: LoginShellEnv = {};
        for (const key of TAKEN) {
          if (typeof stored[key] === 'string') loaded[key] = stored[key];
        }
        return loaded.PATH ? loaded : null;
      } catch (err) {
        caught('loginShellEnv.load', err);
        return null;
      }
    },
    save(shellEnv) {
      try {
        writeFileAtomic(file, JSON.stringify(shellEnv));
      } catch {
        // Only the next launch's head start is lost.
      }
    },
  };
}

/** The PATH and VISUAL a launch runs with; no VISUAL means none. */
type LaunchEnv = { PATH: string; VISUAL?: string };

/** An `apply` that makes `target`'s PATH and VISUAL the launch's, taking out a VISUAL it no longer has. */
export function setLaunchEnv(target: NodeJS.ProcessEnv): (fixed: LaunchEnv) => void {
  return ({ PATH, VISUAL }) => {
    target.PATH = PATH;
    if (VISUAL) target.VISUAL = VISUAL;
    else delete target.VISUAL;
  };
}

interface FixLaunchEnv {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  additions: readonly string[];
  store: ShellEnvStore;
  apply: (fixed: LaunchEnv) => void;
  read?: (env: NodeJS.ProcessEnv) => LoginShellEnv | null;
  readAsync?: (env: NodeJS.ProcessEnv) => Promise<LoginShellEnv | null>;
}

/**
 * Set the launch's PATH and VISUAL through `apply` before it returns, so they
 * are whole before any other module loads. Only a GUI launch reads the login
 * shell; VS Code likewise skips the read for a launch from its CLI and has its
 * own skip variable (VSCODE_SKIP_RESOLVING_SHELL_ENV). The read takes from a
 * third of a second to its timeout (an rc file loading nvm or conda), so a
 * launch with the last launch's read stored applies that one and reads the
 * shell in the background, applying and storing the fresh read when it
 * returns; only a first launch waits for the shell. The promise settles then,
 * true when the fresh read changed PATH, so what was found on the stored one
 * can be looked for again.
 */
export function fixLaunchEnv({
  env,
  platform,
  additions,
  store,
  apply,
  read = (from) => loginShellEnv(userShell(), process.execPath, from),
  readAsync = (from) => loginShellEnvAsync(userShell(), process.execPath, from),
}: FixLaunchEnv): Promise<boolean> {
  // The environment as launched, for every merge and for the shell itself: a
  // shell started from the stored PATH would carry its entries into the
  // fresh read, and a folder gone from the profile would stay forever.
  const launched = { ...env };
  const applyWith = (shellEnv: LoginShellEnv | null) => {
    const fixed = launchEnv(launched, platform, additions, shellEnv);
    apply(fixed);
    return fixed;
  };
  if (platform === 'win32' || keepsOwnEnv(launched)) {
    applyWith(null);
    return Promise.resolve(false);
  }
  const stored = store.load();
  if (!stored) {
    const fresh = read(launched);
    applyWith(fresh);
    if (fresh) store.save(fresh);
    return Promise.resolve(false);
  }
  const first = applyWith(stored);
  return readAsync(launched).then((fresh) => {
    if (!fresh) return false;
    const fixed = applyWith(fresh);
    if (JSON.stringify(fresh) !== JSON.stringify(stored)) store.save(fresh);
    return fixed.PATH !== first.PATH;
  });
}
