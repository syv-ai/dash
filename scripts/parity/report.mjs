// What a new recording changed, as the text of an issue:
//
//   node scripts/parity/report.mjs --log <pnpm parity's output> --tests <vitest's JSON> --out <dir> [--only <scenario,…>]
//
// Run after `pnpm parity` and `pnpm parity:read`, with nothing
// committed since. Writes `issue.md` and `screens.diff` to <dir>, or nothing
// when the recording equals the committed one. With `--only`, the scenarios
// recorded once more because they differed, it says which no longer do. The
// daily workflow runs it (.github/workflows/claude-screens.yml).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT } from '../instance/process.mjs';
import { differing, SCREENS } from './differing.mjs';
import { issueText, notRecorded } from './issueText.mjs';
import { SCENARIOS } from './scenarios.mjs';

const { values } = parseArgs({
  options: {
    log: { type: 'string' },
    tests: { type: 'string' },
    out: { type: 'string' },
    only: { type: 'string' },
  },
});
const git = (...args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const diffOf = (...files) => git('diff', '--unified=1', '--', ...files);
const isPlain = (frame) => JSON.parse(frame).panel?.fidelity === 'plain';

const changed = git('diff', '--name-only', '--', SCREENS).split('\n').filter(Boolean);
const frames = changed.filter((file) => file.endsWith('.frame.txt'));
const names = values.only?.split(',') ?? Object.keys(SCENARIOS);
const log = readFileSync(values.log, 'utf8');
if (values.only) {
  const still = differing(changed, log, names);
  const once = names.filter((name) => !still.includes(name));
  if (once.length) console.info(`Differed only once, so not reported: ${once.join(', ')}`);
}
const { testResults } = JSON.parse(readFileSync(values.tests, 'utf8'));

const text = issueText({
  notRecorded: notRecorded(log, names),
  failedTests: testResults.flatMap(({ message, assertionResults }) => {
    const failed = assertionResults.filter(({ status }) => status === 'failed');
    // A file that didn't load has no results, only a message.
    return failed.length || !message ? failed.map(({ fullName }) => fullName) : [message];
  }),
  unread: frames
    .filter(
      (file) =>
        isPlain(readFileSync(join(ROOT, file), 'utf8')) && !isPlain(git('show', `HEAD:${file}`)),
    )
    .map((file) => basename(file, '.frame.txt')),
  lists: diffOf(`${SCREENS}/commands.txt`, `${SCREENS}/settings.txt`),
  screens: diffOf(`${SCREENS}/*.screen.txt`),
  frames: diffOf(`${SCREENS}/*.frame.txt`),
  transcripts: diffOf(`${SCREENS}/*.transcript.jsonl`),
  entries: diffOf(`${SCREENS}/*.entries.txt`),
  posts: diffOf(`${SCREENS}/*.post.txt`),
});
if (text) {
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, 'issue.md'), text);
  writeFileSync(join(values.out, 'screens.diff'), diffOf(SCREENS));
}
