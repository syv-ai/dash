import * as path from 'path';
import { ExpectedError } from '@shared/caught';

/** A task's folder a delete left on disk, for the person and `dashctl` to hear of. */
export interface FolderKept {
  path: string;
  /** Why, in one sentence. */
  reason: string;
  /** The branch that was to go too and stays with it; null for none. */
  branch: string | null;
}

/** The delete of a worktree stopped at its folder, so what `kept` names is still there.
 *  Without a `cause` Dash refused to delete it, which is an answer. */
export class FolderKeptError extends ExpectedError {
  constructor(
    readonly kept: FolderKept,
    cause?: unknown,
  ) {
    super(`${kept.path} was not deleted: ${kept.reason}`, { cause });
    this.name = 'FolderKeptError';
  }
}

/** Why deleting `folder` failed with `err`, in one sentence that names what it stopped at. */
export function whyKept(folder: string, err: unknown): string {
  const { code, path: at } = err as NodeJS.ErrnoException;
  const what = at && path.relative(folder, at) ? path.basename(at) : 'the folder';
  switch (code) {
    case 'EBUSY':
      return `Something still uses ${what}.`;
    case 'ENOTEMPTY':
      return `Something still writes in ${what}.`;
    case 'EACCES':
    case 'EPERM':
      // Windows answers the same for a file in use, such as a program that runs.
      return process.platform === 'win32'
        ? `Something still uses ${what}, or Dash isn't allowed to delete it.`
        : `Dash isn't allowed to delete ${what}.`;
    default:
      return `Deleting ${what} failed${code ? ` (${code})` : ''}.`;
  }
}
