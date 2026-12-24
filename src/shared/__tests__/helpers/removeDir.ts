import { chmodSync, existsSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';

/**
 * Deletes a test's folder. On Windows `rmSync` refuses a read-only file, which
 * git makes every object, and a folder a process or a watch has yet to let go of.
 */
export function removeDir(dir: string): void {
  if (process.platform === 'win32' && existsSync(dir)) {
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) chmodSync(join(entry.parentPath, entry.name), 0o666);
    }
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
