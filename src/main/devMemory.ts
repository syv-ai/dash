import * as path from 'path';
import { app, powerMonitor } from 'electron';
import { gitPresenceWatchCount, gitWatchCount, workingTreeWatchCount } from '@main/services/git';
import { systemHealthService } from '@main/services/health';
import { memoryWatchCount } from '@main/services/memory';
import { ptyCounts } from '@main/services/session';
import { devMemoryLog, MEMORY_LOG_FILE } from '@main/utils/devMemoryLog';
import { heldWatchCount } from '@main/utils/senderWatches';
import { registerDevMemoryIpc } from '@main/ipc';
import { languageServers } from '@main/lsp';

/**
 * Dev runs only (D205): start the memory log, a sample a minute with main's
 * own counts, and the app-level events (window focus, sleep and wake) that
 * explain a jump. `pnpm memlog` reads the file.
 */
export function startDevMemoryLog(): void {
  const dir = app.getPath('userData');
  devMemoryLog.start(dir);
  registerDevMemoryIpc();
  devMemoryLog.event('app.started');
  app.on('browser-window-focus', () => devMemoryLog.event('window.focus'));
  app.on('browser-window-blur', () => devMemoryLog.event('window.blur'));
  powerMonitor.on('suspend', () => devMemoryLog.event('power.suspend'));
  powerMonitor.on('resume', () => devMemoryLog.event('power.resume'));
  systemHealthService.startMemoryLog(() => ({
    ptys: ptyCounts(),
    watches: {
      git: gitWatchCount(),
      workingTree: workingTreeWatchCount(),
      gitPresence: gitPresenceWatchCount(),
      memory: memoryWatchCount(),
      pageHeld: heldWatchCount(),
    },
    lsp: languageServers.stats(),
  }));
  console.log(`[devMemoryLog] a sample a minute to ${path.join(dir, MEMORY_LOG_FILE)}`);
}
