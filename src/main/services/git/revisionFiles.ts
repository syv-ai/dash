import { gitHost, isGitHostLost } from './GitHost';
import type { BlameLine } from '@shared/editor';
import { parseBlameIncremental } from './blameParser';

/** Twice the editor's large-file cut, so a file just over it still reads, and shows as large. */
const SHOW_MAX_BUFFER = 10 * 1024 * 1024;
const BLAME_MAX_BUFFER = 5 * 1024 * 1024;

/** Git specs need forward slashes: on Windows path.relative() yields '\\', and
 *  `git show HEAD:sub\file` returns '' (the whole file shows as added). Windows
 *  only: on POSIX a backslash is a legal filename character. */
export function toGitPath(relPath: string): string {
  return process.platform === 'win32' ? relPath.replace(/\\/g, '/') : relPath;
}

async function gitShow(cwd: string, spec: string): Promise<string> {
  try {
    const { stdout } = await gitHost.exec(['show', spec], {
      cwd,
      maxBuffer: SHOW_MAX_BUFFER,
      timeout: 15000,
    });
    return stdout;
  } catch (error) {
    // '' reads as a file the revision lacks, which a lost run never showed.
    if (isGitHostLost(error)) throw error;
    return '';
  }
}

/** The text of `relPath` (relative to the worktree's root) at `revision`; ''
 *  when it has none (a file added since, or absent from a root commit's parent). */
export function readFileAtRevision(
  cwd: string,
  revision: string,
  relPath: string,
): Promise<string> {
  return gitShow(cwd, `${revision}:${toGitPath(relPath)}`);
}

/** The staged text of `relPath`; '' when the index has none (an untracked file). */
export function readStagedFile(cwd: string, relPath: string): Promise<string> {
  return gitShow(cwd, `:0:${toGitPath(relPath)}`);
}

/** Each line of `relPath`'s blame, at `revision` or else the working tree.
 *  Untracked, new, binary or unreadable files have none. */
export async function blameFileAt(
  cwd: string,
  relPath: string,
  revision: string | null,
): Promise<BlameLine[]> {
  let stdout: string;
  try {
    ({ stdout } = await gitHost.exec(
      ['blame', '--incremental', ...(revision ? [revision] : []), '--', toGitPath(relPath)],
      { cwd, maxBuffer: BLAME_MAX_BUFFER, timeout: 15000 },
    ));
  } catch {
    return [];
  }
  return parseBlameIncremental(stdout);
}
