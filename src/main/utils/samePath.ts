import * as fs from 'fs';
import * as path from 'path';
import { pathIn } from '@shared/paths';

/** `p` with symlinks resolved as far as it exists, so one to something deleted has its real spelling too. */
function realAsFarAsItExists(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(realAsFarAsItExists(parent), path.basename(p));
  }
}

/**
 * Whether two absolute paths name one file or folder, there or not, however
 * each is spelled: through a symlink (git prints `/private/tmp` for macOS's
 * `/tmp`), with `/` for `\` on Windows (git again), or there in another case.
 */
export function samePath(a: string, b: string): boolean {
  const real = (p: string) => realAsFarAsItExists(path.resolve(p));
  return pathIn(real(a), real(b)) === '';
}
