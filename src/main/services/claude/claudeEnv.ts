import * as os from 'os';
import type { ClaudeHome } from './claudePaths';
import { stripHostTerminalEnv } from './hostTerminalEnv';
import { getWorktreePortEnv } from '@main/services/ports';
import type { TaskEffort } from '@shared/effort';
// Keys a user/task/ports override must never replace. The hook server port
// isn't one: hooks read it from a file (HookServer.portFilePath), since the
// supervisor reuses the dispatch-time env on every respawn.
import { RESERVED_ENV_KEYS } from '@shared/taskEnv';

/**
 * The environment of every `claude` Dash starts for a task: the supervisor
 * dispatch (`--bg`, whose env the supervisor freezes into the job and reuses
 * on every respawn) and the attach client in the task's PTY.
 */

let claudeEnvVars: Record<string, string> = {};

let syncShellEnv = false;

// Settings → Claude's Effort (Ultracode one of its levels): the `--effort` a task
// that sets none starts with (null → no flag, Claude Code decides). A flag, not
// CLAUDE_CODE_EFFORT_LEVEL: that env var outranks `--effort`, so a task's own
// effort couldn't override it, and it doesn't take ultracode.
let defaultEffort: TaskEffort | null = null;

export function setClaudeEnvVars(vars: Record<string, string>): void {
  claudeEnvVars = vars;
}

export function setSyncShellEnv(enabled: boolean): void {
  syncShellEnv = enabled;
}

export function setDefaultEffort(effort: TaskEffort | null): void {
  defaultEffort = effort;
}

export function getDefaultEffort(): TaskEffort | null {
  return defaultEffort;
}

/**
 * The env a task's session itself needs: the user's env vars from settings,
 * then the task's own (Task settings → Environment), then the task's port
 * vars (FRONTEND_PORT=…) so commands resolve the host port the ports panel
 * shows; ports last so neither clobbers an allocated port. Reserved keys are
 * never overridden. A session gets this through its settings file
 * (buildSessionSettings), not its process env.
 */
export function buildSessionEnv(
  cwd?: string,
  taskEnv: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  const merge = (vars: Readonly<Record<string, string>>) => {
    for (const [key, value] of Object.entries(vars)) {
      if (!RESERVED_ENV_KEYS.has(key)) env[key] = value;
    }
  };
  merge(claudeEnvVars);
  merge(taskEnv);
  if (cwd) merge(getWorktreePortEnv(cwd));
  return env;
}

/** The env of a `claude` process in `home`: a minimal set, or with syncShellEnv the full process.env as its base. */
export function buildClaudeEnv(
  home: ClaudeHome,
  isDark: boolean,
  cwd?: string,
): Record<string, string> {
  const isWin = process.platform === 'win32';
  const base: Record<string, string> = syncShellEnv
    ? stripHostTerminalEnv(
        Object.fromEntries(
          Object.entries(process.env).filter((e): e is [string, string] => !!e[1]),
        ),
      )
    : {};

  const env: Record<string, string> = {
    ...base,
    TERM_PROGRAM: 'dash',
    HOME: os.homedir(),
    PATH: process.env.PATH || '',
    // The terminal background, rxvt's "fg;bg" (higher is lighter).
    COLORFGBG: isDark ? '15;0' : '0;15',
    // Dash reads the session's state (`claude agents`, the session registry,
    // trust) from this home, so the process must keep it there.
    ...home.env(),
  };

  if (isWin) {
    // Windows requires system env vars for DNS, credential storage, and Node.js.
    // Includes both casings of SystemRoot since some processes look for one or
    // the other (cmd.exe sets SystemRoot, PowerShell sees SYSTEMROOT in env).
    env.USERNAME = process.env.USERNAME || os.userInfo().username;
    const winVars = [
      'APPDATA',
      'LOCALAPPDATA',
      'USERPROFILE',
      'TEMP',
      'TMP',
      'SystemRoot',
      'SYSTEMROOT',
      'SystemDrive',
      'WINDIR',
      'COMSPEC',
      'PATHEXT',
      'COMPUTERNAME',
      'USERDOMAIN',
      'ProgramFiles',
    ];
    for (const key of winVars) {
      if (process.env[key]) env[key] = process.env[key]!;
    }
  } else {
    env.TERM = 'xterm-256color';
    env.COLORTERM = 'truecolor';
    env.USER = os.userInfo().username;
  }

  if (!syncShellEnv) {
    const authVars = [
      'ANTHROPIC_API_KEY',
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'NO_PROXY',
      'http_proxy',
      'https_proxy',
      'no_proxy',
    ];

    for (const key of authVars) {
      if (process.env[key]) {
        env[key] = process.env[key]!;
      }
    }
  }

  Object.assign(env, buildSessionEnv(cwd));

  // Dash's terminal has its own viewport.
  env.CLAUDE_CODE_NO_FLICKER = '1';

  return env;
}
