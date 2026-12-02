import * as fs from 'fs';
import * as path from 'path';
import type { RealData } from '@main/utils/realData';

/** The data folder a run uses (null: Electron's default, the installed app's) and whether it is the installed app's, or why the run must not start. */
export type DataFolder = { dir: string | null; realData: RealData } | { refusal: string };

interface DataFolderInput {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  isPackaged: boolean;
  appData: string;
  /** Whether a folder holds a database (`app.db`). */
  hasDb: (dir: string) => boolean;
  /** A folder's one spelling, to tell two paths to the same folder (`canonicalDir`). */
  canonical: (dir: string) => string;
}

/**
 * The folder's one spelling: symlinks resolved where it exists, and lower-case
 * where the volume usually ignores case (macOS, Windows), so another spelling
 * of the installed app's folder can't open its database without the guards.
 */
export function canonicalDir(dir: string, platform: NodeJS.Platform = process.platform): string {
  let real = path.resolve(dir);
  try {
    real = fs.realpathSync.native(real);
  } catch {
    // Not there (yet): its spelling as given.
  }
  return platform === 'darwin' || platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * Where Dash keeps its data (the DB, snapshots, the hook-port and control
 * files). `DASH_USER_DATA_DIR` wins, for an extra isolated instance; else
 * `--real-data` points an unpackaged run at the installed app's folder, and
 * without it the run gets its own `Dash-dev`, so it never shares the installed
 * app's database or answers outside `dashctl` calls in its place. An
 * unpackaged run that ends up on the installed app's folder, by either road,
 * runs with the real-data guards, and only where that app has data.
 */
export function dataFolder({
  argv,
  env,
  isPackaged,
  appData,
  hasDb,
  canonical,
}: DataFolderInput): DataFolder {
  const named = env.DASH_USER_DATA_DIR ? path.resolve(env.DASH_USER_DATA_DIR) : null;
  if (isPackaged) return { dir: named, realData: 'off' };
  const wantsRealData = argv.includes('--real-data');
  if (wantsRealData && named) {
    return {
      refusal:
        "--real-data runs on the installed app's data folder, and DASH_USER_DATA_DIR names another. Drop one of them.",
    };
  }
  const installed = path.join(appData, 'Dash');
  const dir = named ?? (wantsRealData ? installed : path.join(appData, 'Dash-dev'));
  if (canonical(dir) !== canonical(installed)) return { dir, realData: 'off' };
  if (!hasDb(dir)) {
    return {
      refusal: `There is no installed Dash data at ${dir} (no app.db). Run the installed Dash once first.`,
    };
  }
  return { dir, realData: argv.includes('--migrate') ? 'migrate' : 'on' };
}

/**
 * What a run that finds another Dash holding its data folder's lock says
 * before it exits, or null for a packaged run, whose second launch hands off
 * to the first in silence. An unpackaged run fails loudly, so `pnpm dev`
 * reports it instead of a quiet exit.
 */
export function lockHeldMessage(
  isPackaged: boolean,
  realData: RealData,
  userData: string,
): string | null {
  if (isPackaged) return null;
  if (realData !== 'off') {
    return `Dash is already running on ${userData}. Quit it, then start this run again.`;
  }
  return (
    `Another dev Dash is running on ${userData}. To run a second one beside it, give it ` +
    'its own data folder and Vite server: DASH_USER_DATA_DIR=<another folder> ' +
    'DASH_DEV_URL=http://localhost:<its Vite port> pnpm dev (Vite takes the next free ' +
    'port, 3001 beside a single run, and prints it).'
  );
}
