/** Which program a command line runs. `ps` prints a path and its arguments with a space between, and
 *  a path can hold spaces itself, so only the disk tells where it ends. A Windows line tells by
 *  itself: such a path is quoted, or ends in its extension. */
import { statSync } from 'fs';
import type { Program } from '@shared/systemHealth';

/** The longest path macOS takes, and as much as is looked at of a Windows one. */
const PATH_MAX_CHARS = 1_024;

/** An installed app's own program. Not one that comes inside an app (Xcode's Python), nor an app in
 *  a build folder (an Electron under development), whose path says more. */
const APP_PROGRAM = /\/Applications\/(?:[^/]+(?<!\.app)\/)*([^/]+)\.app\/Contents\/MacOS\/[^/]+$/;

/** What Windows starts a path with where it means it as it stands. */
const VERBATIM = String.raw`(?:\\\\\?\\|\\\?\?\\)?`;
const WINDOWS_PROGRAM = new RegExp(
  String.raw`^(?:"([^"]+)"|(${VERBATIM}[a-z]:\\.*?\.(?:exe|com))(?=\s|$))`,
  'i',
);

/** The program of a Windows command line that names it by its path; null for any other line. */
export function windowsProgram(command: string): string | null {
  const m = WINDOWS_PROGRAM.exec(command.slice(0, PATH_MAX_CHARS));
  return m ? (m[1] ?? m[2]!) : null;
}

/** Whether it is the window host Windows starts beside a console program: nothing a task ran. */
export function isConsoleHost(command: string): boolean {
  return /\\conhost\.exe$/i.test(windowsProgram(command) ?? '');
}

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
  const onWindows = windowsProgram(command);
  if (onWindows !== null) {
    const file = onWindows.split(/[/\\]/).at(-1)!;
    return { name: file.replace(/\.exe$/i, ''), isApp: false };
  }
  const path = pathOf(command);
  const app = APP_PROGRAM.exec(path)?.[1];
  return app ? { name: app, isApp: true } : { name: path.split('/').at(-1)!, isApp: false };
}
