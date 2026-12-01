/**
 * Filesystem paths as main hands them to the renderer: absolute, with the
 * platform's separator. A path git names (repo-relative, always `/`) needs
 * none of this.
 */

import { URI } from 'vscode-uri';

/** A full path on any platform: `/…`, `C:\…` or `\\server\…`. */
export function isAbsoluteFolder(path: string): boolean {
  return /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(path);
}

/** `path` without its trailing separators; a root keeps its own. */
function trimmed(path: string): string {
  return path.replace(/(.)[\\/]+$/, '$1');
}

// vscode-uri reads a backslash as a separator only when it runs on Windows;
// a Windows path is turned to `/` here so the answer is the same everywhere.
function fileUri(path: string): string {
  return URI.file(path.startsWith('/') ? path : path.replace(/\\/g, '/')).toString();
}

/**
 * `path` as a path inside the folder `root`, `/`-separated as git names it:
 * '' for `root` itself, null for a path outside it or either one relative.
 * Compared as file uris, so the separator and a drive letter's case don't
 * count; a path that names the file another way (a realpath, another case on
 * a case-insensitive disk) is outside.
 */
export function pathIn(root: string, path: string): string | null {
  if (!isAbsoluteFolder(root) || !isAbsoluteFolder(path)) return null;
  const base = fileUri(trimmed(root));
  const uri = fileUri(trimmed(path));
  if (uri === base) return '';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return uri.startsWith(prefix) ? decodeURIComponent(uri.slice(prefix.length)) : null;
}

/** The last name in `path`, by either separator; `path` itself for a root. */
export function basename(path: string): string {
  return trimmed(path).split(/[\\/]/).pop() || path;
}

/** The folder `path` sits in, by either separator; `/` past the top. */
export function dirname(path: string): string {
  return trimmed(path).replace(/[\\/][^\\/]*$/, '') || '/';
}
