import type { TextRange } from '@renderer/lib';
import { isAbsolutePath, isWindowsPath, pathRoot } from '@shared/paths';

/**
 * A file link's path made absolute against the terminal's cwd, with `.` and
 * `..` resolved and the root kept; null when neither is absolute. A drive path
 * comes back with `/`, a share's with `\`; `pathIn` reads either.
 */
export function resolveLinkPath(cwd: string, filePath: string): string | null {
  const joined = isAbsolutePath(filePath) ? filePath : `${cwd}/${filePath}`;
  const root = pathRoot(joined);
  if (!root) return null;
  const out: string[] = [];
  // A POSIX name may hold a `\`: only a Windows path splits on it.
  for (const seg of joined.slice(root.length).split(isWindowsPath(root) ? /[\\/]/ : '/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  if (root.startsWith('\\\\')) return [root, ...out].join('\\');
  return root.replace(/\\/g, '/') + out.join('/');
}

/**
 * The folder an OSC 7 report (`file://host/path`) names; null for anything
 * else. On Windows a host names a share (`\\host\share\…`), unless the path
 * starts with a drive; elsewhere it is the machine's own name, which a POSIX
 * shell sends with every report.
 */
export function osc7Path(data: string, windows: boolean): string | null {
  try {
    const url = new URL(data);
    if (url.protocol !== 'file:') return null;
    const pathname = decodeURIComponent(url.pathname);
    // A Windows shell names `/C:/…`: the drive starts the path.
    if (/^\/[A-Za-z]:/.test(pathname)) return pathname.slice(1);
    if (windows) {
      // Git Bash, MSYS and Cygwin name the drive as a folder (`/c/…`), with
      // the machine's own name as the host.
      const msys = /^\/([A-Za-z])(?:\/|$)/.exec(pathname);
      if (msys) return `${msys[1]!.toUpperCase()}:/${pathname.slice(3)}`;
    }
    if (windows && url.hostname && url.hostname !== 'localhost') {
      return `\\\\${url.hostname}${pathname.replace(/\//g, '\\')}`;
    }
    return pathname || null;
  } catch {
    return null;
  }
}

/** The caret a `path:line:col` link lands on; none without a line. */
export function linkRange(line?: number, col?: number): TextRange | undefined {
  if (line == null) return undefined;
  const c = col ?? 1;
  return { startLineNumber: line, startColumn: c, endLineNumber: line, endColumn: c };
}
