import * as path from 'path';
import { app, powerMonitor } from 'electron';
import { gitStatusWatcher, workingTreeWatcher } from '@main/services/git';
import { systemHealthService } from '@main/services/health';
import { memoryWatcher } from '@main/services/memory';
import { gitPresenceWatcher } from '@main/services/projects';
import { ptyRegistry } from '@main/services/session';
import { devMemoryLog, MEMORY_LOG_FILE } from '@main/utils/devMemoryLog';
import { heldWatchCount } from '@main/utils/senderWatches';
import { languageServers } from '@main/lsp';

/**
 * Dev runs only: start the memory log, a sample a minute with main's
 * own counts, and the app-level events (window focus, sleep and wake) that
 * explain a jump. `pnpm memlog` reads the file.
 */
export function startDevMemoryLog(): void {
  const dir = app.getPath('userData');
  devMemoryLog.start(dir);
  devMemoryLog.event('app.started');
  app.on('browser-window-focus', () => devMemoryLog.event('window.focus'));
  app.on('browser-window-blur', () => devMemoryLog.event('window.blur'));
  powerMonitor.on('suspend', () => devMemoryLog.event('power.suspend'));
  powerMonitor.on('resume', () => devMemoryLog.event('power.resume'));
  systemHealthService.startMemoryLog(() => ({
    ptys: ptyRegistry.counts(),
    watches: {
      git: gitStatusWatcher.watchCount(),
      workingTree: workingTreeWatcher.watchCount(),
      gitPresence: gitPresenceWatcher.watchCount(),
      memory: memoryWatcher.watchCount(),
      pageHeld: heldWatchCount(),
    },
    lsp: languageServers.stats(),
  }));
  console.log(`[devMemoryLog] a sample a minute to ${path.join(dir, MEMORY_LOG_FILE)}`);
}
