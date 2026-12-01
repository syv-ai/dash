import type { TextRange } from '@renderer/lib';
import { isAbsolutePath, pathRoot } from '@shared/paths';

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
  for (const seg of joined.slice(root.length).split(/[\\/]/)) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  if (root.startsWith('\\\\')) return [root, ...out].join('\\');
  return root.replace(/\\/g, '/') + out.join('/');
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
