import { basename } from 'node:path';
import { notRecorded } from './issueText.mjs';

/** Where the recordings are, from the checkout's root. */
export const SCREENS = 'src/main/claudeContract/screenReader/__tests__/screens';

/** The files that aren't named after the scenario that writes them. */
const WRITTEN_BY = { 'commands.txt': 'lists', 'settings.txt': 'lists' };

const scenarioOf = (file) => WRITTEN_BY[basename(file)] ?? basename(file).split('.')[0];

/** Those of `names` that a recording changed `files` of, or that it couldn't record by its `log`. */
export function differing(files, log, names) {
  const changed = new Set(files.map(scenarioOf));
  return names.filter((name) => changed.has(name) || notRecorded(log, [name]).length > 0);
}
