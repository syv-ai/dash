import { app, shell } from 'electron';
import * as os from 'os';
import type { LinkOpenerDeps } from '@main/utils/linkOpener';
import { resolveTargetReal } from '@main/services/editor';

/** The opener's deps on Electron and the disk; the caller wires what knows tasks and windows. */
export function linkOpenerDeps(
  wiring: Pick<LinkOpenerDeps, 'taskRoot' | 'forward'>,
): LinkOpenerDeps {
  return {
    openExternal: (url) => shell.openExternal(url),
    openPath: (p) => shell.openPath(p),
    showItemInFolder: (p) => shell.showItemInFolder(p),
    appNameForProtocol: (protocol) => app.getApplicationNameForProtocol(protocol),
    realpath: resolveTargetReal,
    platform:
      process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
    localHost: os.hostname(),
    now: Date.now,
    ...wiring,
  };
}
