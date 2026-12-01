import * as path from 'path';
import * as os from 'os';
import { installGlobalErrorHandlers } from '@main/services/telemetry';
import { loginShellEnv } from '@main/utils/loginShellEnv';

/**
 * What runs before main.ts loads (entry.ts requires this first): the guards
 * and the PATH every later module, and every child process, relies on. It
 * imports only telemetry and one helper from utils, so the PATH fix doesn't
 * wait on main's modules.
 */

// ── Stderr EPIPE Guard ───────────────────────────────────────
process.stderr.on('error', (err) => {
  if ((err as NodeJS.ErrnoException).code === 'EPIPE') return;
  throw err;
});

// ── Global Error Handlers ────────────────────────────────────
// Last-resort uncaughtException / unhandledRejection handlers: log + report to
// telemetry, then keep running. Installed before anything else so startup
// errors are caught too (telemetry.capture no-ops until initialize() runs).
installGlobalErrorHandlers();

// ── PATH Fix ──────────────────────────────────────────────────
function fixPath(): void {
  const currentPath = process.env.PATH || '';
  const additions: string[] = [];

  if (process.platform === 'darwin') {
    const home = os.homedir();
    additions.push(
      path.join(home, '.local/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    );
  } else if (process.platform === 'linux') {
    const home = os.homedir();
    additions.push(
      path.join(home, '.npm-global/bin'),
      path.join(home, '.local/bin'),
      '/usr/local/bin',
    );
  } else if (process.platform === 'win32') {
    // Common Node/npm install locations on Windows including nvm4w
    const home = os.homedir();
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    additions.push(
      path.join(appData, 'npm'),
      path.join(localAppData, 'Programs', 'nodejs'),
      'C:\\Program Files\\nodejs',
      'C:\\Program Files\\Git\\bin',
      'C:\\Program Files\\Git\\usr\\bin',
    );
    // Version managers set env vars pointing to the active Node.js directory
    if (process.env.NVM_SYMLINK) additions.push(process.env.NVM_SYMLINK);
    if (process.env.NVM_HOME) additions.push(process.env.NVM_HOME);
    if (process.env.FNM_DIR) additions.push(path.join(process.env.FNM_DIR, 'aliases', 'default'));
    if (process.env.VOLTA_HOME) additions.push(path.join(process.env.VOLTA_HOME, 'bin'));
  }

  const shellEnv = process.platform === 'win32' ? null : loginShellEnv();
  // A GUI launch has no editor of the user's; a terminal launch's own wins.
  for (const key of ['VISUAL', 'EDITOR'] as const) {
    if (!process.env[key] && shellEnv?.[key]) process.env[key] = shellEnv[key];
  }

  // The shell's PATH first, so Homebrew's or nvm's tools beat the system's.
  const pathSep = process.platform === 'win32' ? ';' : ':';
  const pathSet = new Set([
    ...(shellEnv?.PATH?.split(pathSep) ?? []),
    ...currentPath.split(pathSep),
    ...additions,
  ]);
  process.env.PATH = [...pathSet].join(pathSep);
}

fixPath();
