// The task switches perf:switch and perf:profile measure: each pair `a,b`
// selects a first (unmeasured), then switches b, a, b, a… `runs` times each way.

import { runPage } from './cdpClient.mjs';
import { sleep } from './cli.mjs';

/** The `performance.mark` set at each measured click. */
export const SWITCH_MARK = 'perf:switch';

/** `3,4` as [3, 4]. */
export function parsePair(text) {
  const pair = text.split(',').map(Number);
  if (pair.length !== 2 || !pair.every(Number.isInteger)) {
    throw new Error(`--pairs takes task numbers as a,b (got ${text})`);
  }
  return pair;
}

/** `2:README.md` as { task: 2, file: 'README.md' }: open that file in that task first. */
export function parseOpen(text) {
  const at = text.indexOf(':');
  const task = Number(text.slice(0, at));
  if (at < 1 || !Number.isInteger(task)) throw new Error(`--open takes task:file (got ${text})`);
  return { task, file: text.slice(at + 1) };
}

/** The switches to make: the unmeasured setup ones have no label. */
export function switchSteps(pairs, runs) {
  return pairs.flatMap(([a, b]) => [
    { task: a, label: null },
    ...Array.from({ length: runs }, () => [
      { task: b, label: `${a}→${b}` },
      { task: a, label: `${b}→${a}` },
    ]).flat(),
  ]);
}

/** Open each file in its task, so that task shows expanded. */
export async function openFiles(session, opens) {
  for (const open of opens) await runPage(session, 'openFile', open);
}

/** Make `steps`, `gapMs` apart; resolves with each measured one's label and first-frame ms. */
export async function driveSwitches(session, steps, gapMs) {
  const measured = [];
  for (const { task, label } of steps) {
    const firstFrameMs = await runPage(session, 'switch', { task, mark: label && SWITCH_MARK });
    if (label) measured.push({ label, firstFrameMs });
    await sleep(gapMs);
  }
  return measured;
}

/** The flags both switch commands take, and the drive they describe. */
export const SWITCH_FLAGS = ['--dir', '--pairs', '--runs', '--open', '--gap'];

export function switchDrive(args) {
  const pairs = args.list('--pairs').map(parsePair);
  if (!pairs.length) throw new Error('--pairs a,b [c,d …] is required');
  return {
    steps: switchSteps(pairs, args.number('--runs', 2)),
    opens: args.list('--open').map(parseOpen),
    gapMs: args.number('--gap', 1800),
  };
}
