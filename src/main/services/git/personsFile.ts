import { ExpectedError } from '@shared/caught';

/** A file or folder in the person's own tree that Dash's user may not read, or a
 *  link there that leads back to itself: theirs to decide, where one of Dash's own would be a fault. */
class UnreadableError extends ExpectedError {
  constructor() {
    super("Dash can't read a file in the person's folder");
    this.name = 'UnreadableError';
  }
}

/** A failed read in the person's tree: an answer when it was refused or goes round in a loop, else `err` as it is. */
export function readRefusal(err: unknown): unknown {
  const { code } = err as NodeJS.ErrnoException;
  return code === 'EACCES' || code === 'EPERM' || code === 'ELOOP' ? new UnreadableError() : err;
}
