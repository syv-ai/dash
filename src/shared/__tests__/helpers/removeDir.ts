import { rm } from 'fs/promises';

/**
 * Deletes a test's folder. Never `rmSync`: under Electron on Windows it empties
 * the folder a junction points to, refuses the read-only files git writes, and
 * blocks the event loop a read still under way needs to close its file.
 */
export function removeDir(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
