import { app, shell } from 'electron';
import * as os from 'os';
import type { Task } from '@shared/types';
import type { LinkOpenerDeps } from '@main/utils/linkOpener';
import { resolveTargetReal } from '@main/services/editor';
import { sendTo } from '@main/utils/broadcast';

type OsCalls = Pick<
  LinkOpenerDeps,
  'openExternal' | 'openPath' | 'showItemInFolder' | 'appNameForProtocol'
>;

/** The smoke run's (`DASH_LINKS_DRY_RUN=1`): nothing reaches an app, and `dash-smoke:` has one to name. */
const DRY_RUN: OsCalls = {
  openExternal: async () => {},
  openPath: async () => '',
  showItemInFolder: () => {},
  appNameForProtocol: (protocol) =>
    protocol === 'dash-smoke://' ? 'Smoke App' : app.getApplicationNameForProtocol(protocol),
};

interface Wiring {
  /** The DB's task by id (`DatabaseService.getTask`). */
  getTask(taskId: string): Pick<Task, 'path'> | undefined;
}

/** The opener's deps on Electron, the disk and the window; the caller wires what knows tasks. */
export function linkOpenerDeps({ getTask }: Wiring): LinkOpenerDeps {
  const deps: LinkOpenerDeps = {
    openExternal: (url) => shell.openExternal(url),
    openPath: (p) => shell.openPath(p),
    showItemInFolder: (p) => shell.showItemInFolder(p),
    appNameForProtocol: (protocol) => app.getApplicationNameForProtocol(protocol),
    realpath: resolveTargetReal,
    platform:
      process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
    localHost: os.hostname(),
    now: Date.now,
    // An archived task keeps its root: a wider root only opens more links in Dash's editor, none in the OS.
    taskRoot: (taskId) => getTask(taskId)?.path,
    forward: (win, url) => void sendTo(win, 'links:incoming', { url }),
  };
  // A packaged build ignores the switch, whatever its env says.
  const dryRun = !app.isPackaged && process.env.DASH_LINKS_DRY_RUN === '1';
  return dryRun ? { ...deps, ...DRY_RUN } : deps;
}
