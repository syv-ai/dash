import { app } from 'electron';
import * as path from 'path';
import * as os from 'os';
import { setFaultSink } from '@shared/caught';
import { followRun, installGlobalErrorHandlers, telemetryService } from '@main/services/telemetry';
import { fixLaunchEnv, setLaunchEnv, shellEnvFile } from '@main/utils/loginShellEnv';
import { TASK_TAG } from '@main/utils/taskTag';

/**
 * What runs before main.ts loads (entry.ts requires this first): the guards
 * and the PATH every later module, and every child process, relies on. It
 * imports only Electron's app, telemetry and three helpers, so the
 * PATH fix doesn't wait on main's modules.
 */

// ── EPIPE Guard ──────────────────────────────────────────────
// A log line after whoever read Dash's output is gone is no error.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EPIPE') throw err;
  });
}

// ── Global Error Handlers ────────────────────────────────────
// Last-resort uncaughtException / unhandledRejection handlers: log + report to
// telemetry, then keep running. Telemetry starts here and not once the app is
// ready, so an error while main.ts and its imports load is reported too, and
// the run's end is told whether or not they loaded.
installGlobalErrorHandlers();
telemetryService.initialize();
setFaultSink((where, error) => void telemetryService.captureException(error, { source: where }));
followRun(app, telemetryService);

// ── Inherited task tag ───────────────────────────────────────
// A Dash started inside a task carries that task's tag. What this one starts isn't the
// task's, and the supervisor it may start would hand the tag to every session.
delete process.env[TASK_TAG];

// ── PATH Fix ──────────────────────────────────────────────────
function fixPath(): Promise<boolean> {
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

  return fixLaunchEnv({
    env: process.env,
    platform: process.platform,
    additions,
    // userData is set (entry.ts) and holds the single-instance lock by now.
    store: shellEnvFile(path.join(app.getPath('userData'), 'login-shell-env.json')),
    apply: setLaunchEnv(process.env),
  });
}

/** Settles once the background login-shell read has landed: true when it changed PATH. */
export const launchPathSettled = fixPath();
