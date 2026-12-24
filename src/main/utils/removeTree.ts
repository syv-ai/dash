import { promises as fs } from 'original-fs';

/**
 * Deletes a folder and all in it; nothing there is fine. The one way to delete
 * a tree that isn't Dash's own, as each other way fails on one:
 *
 * - Electron's own `fs` takes an `.asar` file for a folder, so its `rm` stops
 *   half way at any `node_modules` with Electron in it. `original-fs` is Node's.
 *   (`process.noAsar` would switch it off for everything else that runs meanwhile.)
 * - `rmSync` goes through a junction on Windows (a linked `node_modules`) and
 *   empties the folder it points to, and it refuses read-only files.
 *
 * It retries, as on Windows a process that just ended or a virus scanner can
 * hold a file a moment longer.
 */
export function removeTree(dir: string): Promise<void> {
  return fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
