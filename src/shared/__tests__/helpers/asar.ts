import { copyFileSync } from 'original-fs';
import * as path from 'path';

/**
 * Puts a real `.asar` at `to`: the one Electron ships, as tests run on its
 * binary. Electron's `fs` can't copy one, and takes only a real one for a folder.
 */
export function placeAsar(to: string): void {
  copyFileSync(path.join(process.resourcesPath, 'default_app.asar'), to);
}
