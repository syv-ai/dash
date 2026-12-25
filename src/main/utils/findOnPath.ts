import * as fs from 'fs';
import * as path from 'path';

function isExecutableFile(file: string): boolean {
  fs.accessSync(file, fs.constants.X_OK);
  return fs.statSync(file).isFile();
}

/** Whether `file` can be run; what can't be asked about can't (a Windows app alias refuses `stat`). */
function isProgram(file: string): boolean {
  try {
    return isExecutableFile(file);
  } catch {
    return false;
  }
}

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
      if (isProgram(candidate)) return candidate;
    }
  }
  return null;
}
