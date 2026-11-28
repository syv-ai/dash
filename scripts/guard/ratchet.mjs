// Count ratchets against scripts/guard/baseline.json. A count may fall, never
// rise: a rise fails, a fall asks you to lower the baseline.
//
//   node scripts/guard/ratchet.mjs tests   passed tests (from .cache/vitest.json) must not drop
//
// The test count is the one ratchet that may only go up.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BASELINE = resolve(ROOT, 'scripts/guard/baseline.json');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function tests() {
  const report = resolve(ROOT, '.cache/vitest.json');
  let passed;
  try {
    passed = readJson(report).numPassedTests;
  } catch {
    console.error(`ratchet: no test report at ${report}; run \`pnpm verify\`.`);
    return 1;
  }
  const floor = readJson(BASELINE).tests;
  if (passed < floor) {
    console.error(`ratchet: tests ${passed} < ${floor} (baseline). A test was lost.`);
    return 1;
  }
  if (passed > floor)
    console.log(`ratchet: tests ${passed} > ${floor}: raise the baseline to ${passed}.`);
  else console.log(`ratchet: tests ${passed} (baseline).`);
  return 0;
}

const commands = { tests };
const command = commands[process.argv[2]];
if (!command) {
  console.error(`usage: node scripts/guard/ratchet.mjs <${Object.keys(commands).join('|')}>`);
  process.exit(2);
}
process.exit(command());
