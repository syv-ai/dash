// Prints the scenarios to record once more, as `pnpm parity --only` takes them,
// or nothing:
//
//   node scripts/parity/again.mjs --log <pnpm parity's output>
//
// They are those that differ from the committed recording, or failed. Now and
// then Claude Code draws a prompt twice, so one difference is no news yet.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ROOT } from '../instance/process.mjs';
import { differing, SCREENS } from './differing.mjs';
import { SCENARIOS } from './scenarios.mjs';

const { values } = parseArgs({ options: { log: { type: 'string' } } });
const changed = execFileSync('git', ['diff', '--name-only', '--', SCREENS], {
  cwd: ROOT,
  encoding: 'utf8',
});
const files = changed.split('\n').filter(Boolean);
console.info(differing(files, readFileSync(values.log, 'utf8'), Object.keys(SCENARIOS)).join(','));
