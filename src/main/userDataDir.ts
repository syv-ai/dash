import * as path from 'path';
import type { RealData } from './utils/realData';

/**
 * Where Dash keeps its data (the DB, snapshots, the hook-port and control files).
 * Null keeps Electron's default (`<appData>/Dash`, the installed app's).
 * `DASH_USER_DATA_DIR` wins, for an extra isolated instance; else `--real-data`
 * points an unpackaged run at the installed app's folder, and without it the
 * run gets its own `Dash-dev`, so it never shares the installed app's database
 * or answers outside `dashctl` calls in its place.
 */
export function userDataDir(
  env: NodeJS.ProcessEnv,
  isPackaged: boolean,
  appData: string,
  realData: RealData,
): string | null {
  if (env.DASH_USER_DATA_DIR) return path.resolve(env.DASH_USER_DATA_DIR);
  if (isPackaged) return null;
  return path.join(appData, realData === 'off' ? 'Dash-dev' : 'Dash');
}
