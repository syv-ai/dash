/**
 * Whether this run, unpackaged, is on the installed app's data folder
 * (`--real-data`), and with `--migrate` may also migrate its database.
 * entry.ts decides it once from the folder it chose (`dataFolder`), before
 * anything reads it; every other run, the packaged app and tests are `'off'`.
 */
export type RealData = 'off' | 'on' | 'migrate';

let mode: RealData = 'off';

let decided = false;

/** Once, by entry.ts: a second call would mean two answers in one run. */
export function setRealData(next: RealData): void {
  if (decided) throw new Error('setRealData: already decided for this run');
  decided = true;
  mode = next;
}

export function realData(): RealData {
  return mode;
}
