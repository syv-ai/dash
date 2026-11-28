import * as path from 'path';
import * as os from 'os';
import { installGlobalErrorHandlers } from '@main/services/telemetry';

/**
 * What runs before main.ts loads (entry.ts requires this first): the guards
 * and the PATH every later module, and every child process, relies on. It
 * imports only telemetry, so the PATH fix doesn't wait on main's modules.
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
    // Try to get login shell PATH
    try {
      const { execSync } = require('child_process');
      const shellPath = execSync('zsh -ilc "echo $PATH"', {
        encoding: 'utf-8',
        timeout: 3000,
      }).trim();
      if (shellPath) {
        additions.push(...shellPath.split(':'));
      }
    } catch {
      // Ignore — best effort
    }
  } else if (process.platform === 'linux') {
    const home = os.homedir();
    additions.push(
      path.join(home, '.nvm/versions/node/*/bin'),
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

  const pathSep = process.platform === 'win32' ? ';' : ':';
  const pathSet = new Set(currentPath.split(pathSep));
  for (const p of additions) {
    pathSet.add(p);
  }
  process.env.PATH = [...pathSet].join(pathSep);
}

fixPath();
