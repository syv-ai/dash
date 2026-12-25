import type { TextRange } from '@renderer/lib';
import { fromMsysPath } from '@shared/paths';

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
      // Git Bash names the machine itself as the host, so its drive isn't a share's.
      const local = fromMsysPath(pathname);
      if (local !== pathname) return local;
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
