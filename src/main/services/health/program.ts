/** Which program a command line runs. `ps` prints a path and its arguments with a space between, and
 *  a path can hold spaces itself, so only the disk tells where it ends. */
import { statSync } from 'fs';
import type { Program } from '@shared/systemHealth';

/** The longest path macOS takes. */
const PATH_MAX_CHARS = 1_024;

/** An installed app's own program. Not one that comes inside an app (Xcode's Python), nor an app in
 *  a build folder (an Electron under development), whose path says more. */
const APP_PROGRAM = /\/Applications\/(?:[^/]+(?<!\.app)\/)*([^/]+)\.app\/Contents\/MacOS\/[^/]+$/;

function isFile(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

function pathOf(command: string): string {
  const line = command.slice(0, PATH_MAX_CHARS);
  const words = line.split(' ');
  if (!line.startsWith('/')) return words[0]!;
  let path = '';
  for (const word of words) {
    path += path ? ` ${word}` : word;
    if (isFile(path)) return path;
  }
  return words[0]!;
}

export function programOf(command: string): Program {
  const path = pathOf(command);
  const app = APP_PROGRAM.exec(path)?.[1];
  return app ? { name: app, isApp: true } : { name: path.split('/').at(-1)!, isApp: false };
}
