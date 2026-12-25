import { app } from 'electron';
import { caught } from '@shared/caught';
import { disposeTelemetry } from '@main/services/telemetry';
import { flushDriftLog } from '@main/claudeContract';
import { disposeMemory } from '@main/services/memory';
import { disposeGit } from '@main/services/git';
import { disposeClaude } from '@main/services/claude';
import { disposeSession } from '@main/services/session';
import { disposeUsage } from '@main/services/usage';
import { disposeProjects } from '@main/services/projects';
import { disposePorts } from '@main/services/ports';
import { disposeClaudeUpdate } from '@main/services/claude/update';
import { disposeAppUpdate } from '@main/services/appUpdate';
import { disposeHealth } from '@main/services/health';
import { languageServers } from '@main/lsp';

/**
 * What quit disposes, in order: the hook server stops before the PTYs die, and
 * telemetry goes last, to send what the others reported. Nothing closes the
 * database: the process's exit closes it and folds the WAL in, and a close
 * before that would refuse a task start still landing in the exit window.
 */
const QUIT_STEPS: readonly (readonly [name: string, run: () => unknown])[] = [
  ['appUpdate', disposeAppUpdate],
  ['claude', disposeClaude],
  // Removes the control API's port file.
  ['control', async () => (await import('@main/control')).stopControl()],
  ['claudeUpdate', disposeClaudeUpdate],
  ['health', disposeHealth],
  ['usage', disposeUsage],
  ['session', disposeSession],
  // A shutdown handshake, SIGKILL after each server's budget.
  ['lsp', () => languageServers.shutdownAll()],
  ['git', disposeGit],
  ['projects', disposeProjects],
  ['ports', disposePorts],
  ['memory', disposeMemory],
  ['claudeContract', flushDriftLog],
  ['telemetry', disposeTelemetry],
];

// Set once cleanup has finished so the re-issued quit passes straight through.
let quitCleanupComplete = false;

/** Hold each quit until `QUIT_STEPS` have run, or for 8 s. */
export function installQuit(): void {
  app.on('before-quit', (event) => {
    // Second pass (after cleanup re-issues app.quit()): let the quit proceed.
    if (quitCleanupComplete) return;
    // Hold the quit so the attach clients and shells can exit gracefully (and,
    // with stopSessionsOnQuit, the supervisor gets its `claude stop` calls).
    event.preventDefault();

    // Hard safety net: never let a hung cleanup wedge the quit. app.exit bypasses
    // before-quit entirely and force-terminates.
    const forceExit = setTimeout(() => app.exit(0), 8000);

    const started = Date.now();
    void (async () => {
      // One step failing must not keep the rest from running.
      for (const [name, run] of QUIT_STEPS) {
        try {
          await run();
        } catch (err) {
          caught('quit.step', err, `${name} was not disposed`);
        }
      }

      // Cleanup done — cancel the safety net and let the re-issued quit through.
      clearTimeout(forceExit);
      // The smoke run reads this line: Dash's own share of a quit, up to where
      // Electron takes over (its teardown after that stretches to seconds under
      // load), logged only once the re-issued quit has gone through.
      app.once('will-quit', () => console.log(`[main] quit: through in ${Date.now() - started}ms`));
      quitCleanupComplete = true;
      // Not inline: a quick cleanup ends inside Electron's own quit call, which
      // would reset its quitting flag after this nested one, leaving Dash up.
      setImmediate(() => app.quit());
    })();
  });
}
