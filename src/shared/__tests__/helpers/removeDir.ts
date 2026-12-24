import { promises as fs } from 'original-fs';
import { retryWhileHeld } from '@shared/whileHeld';

/**
 * Deletes a test's folder, as `removeTreeOnceFree` (main/utils) does a person's;
 * shared can't import it. Never `rmSync`: under Electron on Windows it empties
 * the folder a junction points to, refuses the read-only files git writes, and
 * blocks the event loop a read still under way needs to close its file.
 */
export function removeDir(dir: string): Promise<void> {
  return retryWhileHeld(() => fs.rm(dir, { recursive: true, force: true }));
}
