export interface LineRange {
  start: number;
  end: number;
}

/** A reference to paste into a prompt or chat: `src/a.ts:12` or `src/a.ts:12-18`. */
export function fileRef(filePath: string, lines: LineRange | null): string {
  if (!lines) return filePath;
  const lo = Math.min(lines.start, lines.end);
  const hi = Math.max(lines.start, lines.end);
  return lo === hi ? `${filePath}:${lo}` : `${filePath}:${lo}-${hi}`;
}

/**
 * A tab's file outside the task's worktree, named by its absolute path: its
 * scratchpad or its project's memory (A10). It opens as a plain file.
 */
export function isOutsideWorktree(filePath: string): boolean {
  return filePath.startsWith('/');
}

/** `filePath` resolved against the repo root `cwd`; an outside file's is its own. */
export function absolutePath(cwd: string, filePath: string): string {
  if (isOutsideWorktree(filePath)) return filePath;
  return `${cwd.replace(/\/+$/, '')}/${filePath}`;
}
