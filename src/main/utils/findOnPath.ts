import * as fs from 'fs';
import * as path from 'path';

/**
 * The first executable file named `name` on `pathEnv`, or null. On Windows it
 * looks for `name.exe`, then `name.cmd` (npm's shims). Reads the file system
 * only, so nothing is spawned to ask `which` or `where.exe`.
 */
export function findOnPath(
  name: string,
  pathEnv: string = process.env.PATH ?? '',
  platform: NodeJS.Platform = process.platform,
): string | null {
  const sep = platform === 'win32' ? ';' : ':';
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    for (const n of names) {
      const candidate = path.join(dir, n);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
      } catch {
        // Not here, or not a program.
        continue;
      }
      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
  return null;
}
