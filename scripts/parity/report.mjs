// What a new recording changed, as the text of an issue:
//
//   node scripts/parity/report.mjs --log <pnpm parity's output> --tests <vitest's JSON> --out <dir>
//
// Run after `pnpm parity` and `pnpm parity:read`, with nothing
// committed since. Writes `issue.md` and `screens.diff` to <dir>, or nothing
// when the recording equals the committed one. The daily workflow runs it
// (.github/workflows/claude-screens.yml).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT } from '../instance/process.mjs';
import { issueText, notRecorded } from './issueText.mjs';
import { SCENARIOS } from './scenarios.mjs';

const SCREENS = 'src/main/claudeContract/screenReader/__tests__/screens';

const { values } = parseArgs({
  options: { log: { type: 'string' }, tests: { type: 'string' }, out: { type: 'string' } },
});
const git = (...args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const diffOf = (...files) => git('diff', '--unified=1', '--', ...files);
const isPlain = (frame) => JSON.parse(frame).panel?.fidelity === 'plain';

const changed = git('diff', '--name-only', '--', SCREENS).split('\n').filter(Boolean);
const frames = changed.filter((file) => file.endsWith('.frame.txt'));
const { testResults } = JSON.parse(readFileSync(values.tests, 'utf8'));

const text = issueText({
  notRecorded: notRecorded(readFileSync(values.log, 'utf8'), Object.keys(SCENARIOS)),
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
