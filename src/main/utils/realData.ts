import { app } from 'electron';

/**
 * Whether an unpackaged run uses the installed app's data folder:
 * `--real-data` does, and `--real-data --migrate` also lets this build migrate
 * its database. A packaged run is the installed app, so it ignores both.
 * (Two plain switches: `pnpm dev` hands them on through concurrently, which
 * shell-quotes an `=` into `\=`, and that survives as-is on Windows.)
 */
export type RealData = 'off' | 'on' | 'migrate';

export function parseRealData(argv: readonly string[], isPackaged: boolean): RealData {
  if (isPackaged || !argv.includes('--real-data')) return 'off';
  return argv.includes('--migrate') ? 'migrate' : 'on';
}

/** This run's mode, from its own command line. */
export function realData(): RealData {
  return parseRealData(process.argv, app.isPackaged);
}
