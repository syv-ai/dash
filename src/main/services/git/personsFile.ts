import { ExpectedError } from '@shared/caught';

/** A file or folder in the person's own tree that Dash's user may not read:
 *  theirs to decide, where one of Dash's own would be a fault. */
class UnreadableError extends ExpectedError {
  constructor() {
    super("Dash may not read a file in the person's folder");
    this.name = 'UnreadableError';
  }
}

/** A failed read in the person's tree: an answer when it was refused, else `err` as it is. */
export function readRefusal(err: unknown): unknown {
  const { code } = err as NodeJS.ErrnoException;
  return code === 'EACCES' || code === 'EPERM' ? new UnreadableError() : err;
}
