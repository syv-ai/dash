// The task switches perf switch and perf profile measure: each pair `a,b`
// selects a first (unmeasured), then switches b, a, b, a… `runs` times each way.

import { sleep } from '../instance/process.mjs';
import { runPage } from './cdpClient.mjs';

/** The `performance.mark` set at each measured click. */
export const SWITCH_MARK = 'perf:switch';
/** Between switches: long enough for a switch's deferred work to settle. */
const GAP_MS = 1800;

/** What the page scripts click: a task's sidebar row, and the button that shows a folded sidebar. */
const sidebar = (task) => ({
  row: `[role=treeitem][data-key="t:t${task}"]`,
  showSidebar: '[aria-label="Show sidebar"]',
});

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
  for (const { task, file } of opens) {
    await runPage(session, 'openFile', { ...sidebar(task), task, file });
  }
}

/** Make `steps`, GAP_MS apart; resolves with each measured one's label and first-frame ms. */
export async function driveSwitches(session, steps) {
  const measured = [];
  for (const { task, label } of steps) {
    const firstFrameMs = await runPage(session, 'switch', {
      ...sidebar(task),
      task,
      mark: label && SWITCH_MARK,
    });
    if (label) measured.push({ label, firstFrameMs });
    await sleep(GAP_MS);
  }
  return measured;
}

/** The flags both switch commands take, their usage, and the drive they describe. */
export const SWITCH_FLAGS = ['--dir', '--pairs', '--runs', '--open'];
export const SWITCH_USAGE = '--dir <d> --pairs 3,4 [3,2 …] [--runs 2] [--open 2:README.md …]';

export function switchDrive(args) {
  const pairs = args.list('--pairs').map(parsePair);
  if (!pairs.length) throw new Error('--pairs a,b [c,d …] is required');
  return {
    steps: switchSteps(pairs, args.number('--runs', 2)),
    opens: args.list('--open').map(parseOpen),
  };
}
