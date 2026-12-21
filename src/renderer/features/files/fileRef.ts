import { trimEnd } from '@shared/trimChars';
import { lineSpan, type LineRange } from '@shared/lineRange';
import { isAbsolutePath } from '@shared/paths';

/** A reference to paste into a prompt or chat: `src/a.ts:12` or `src/a.ts:12-18`. */
export function fileRef(filePath: string, lines: LineRange | null): string {
  return lines ? `${filePath}:${lineSpan(lines)}` : filePath;
}

/**
 * A tab's file outside the task's worktree, named by its absolute path: its
 * scratchpad or its project's memory. It opens as a plain file.
 */
export function isOutsideWorktree(filePath: string): boolean {
  return isAbsolutePath(filePath);
}

/** `filePath` resolved against the repo root `cwd`; an outside file's is its own. */
export function absolutePath(cwd: string, filePath: string): string {
  if (isOutsideWorktree(filePath)) return filePath;
  return `${trimEnd(cwd, '\\/')}/${filePath}`;
}
