import type { TextRange } from '@renderer/lib';
import { isAbsoluteFolder } from '@shared/paths';

/**
 * A file link's path as an absolute POSIX path, `.` and `..` resolved against
 * the terminal's cwd; null when the link or the cwd is a Windows path, which
 * the caller hands to the external editor instead.
 */
export function resolveLinkPath(cwd: string, filePath: string): string | null {
  const joined = isAbsoluteFolder(filePath) ? filePath : `${cwd}/${filePath}`;
  if (!joined.startsWith('/')) return null;
  const out: string[] = [];
  for (const seg of joined.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `/${out.join('/')}`;
}

/** The folder an OSC 7 report (`file://host/path`) names; null for anything else. */
export function osc7Path(data: string): string | null {
  try {
    const url = new URL(data);
    if (url.protocol !== 'file:') return null;
    // A Windows shell names `/C:/…`: the drive starts the path.
    return decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, '$1') || null;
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
