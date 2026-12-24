import { promises as fs } from 'original-fs';
import { retryWhileHeld } from '@shared/whileHeld';

/**
 * Deletes a folder and all in it, in one pass; nothing there is fine. The one
 * way to delete a tree that isn't Dash's own, as each other way fails on one:
 *
 * - Electron's own `fs` takes an `.asar` file for a folder, so its `rm` stops
 *   half way at any `node_modules` with Electron in it. `original-fs` is Node's.
 *   (`process.noAsar` would switch it off for everything else that runs meanwhile.)
 * - `rmSync` goes through a junction on Windows (a linked `node_modules`) and
 *   empties the folder it points to, and it refuses read-only files.
 */
export function removeTree(dir: string): Promise<void> {
  return fs.rm(dir, { recursive: true, force: true });
}

/**
 * `removeTree` for a tree something may still hold a moment longer: on Windows
 * a process that just ended, or a virus scanner. Not `rm`'s own `maxRetries`:
 * that starts over at every folder level, so a file held a few folders down
 * keeps it going for hours.
 */
export function removeTreeOnceFree(dir: string): Promise<void> {
  return retryWhileHeld(() => removeTree(dir));
}
