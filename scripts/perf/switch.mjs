// perf switch: task switches by sidebar click (drive.mjs), traced. Per
// switch, the ms to the first frame, and the renderer's, GPU's and browser
// main's busy ms in the WINDOW_MS after the click (the longest task in
// brackets); then the median per direction. --open opens a file in a task
// first, so it shows expanded. The trace is kept in <d>/traces/ for DevTools'
// Performance panel.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectRenderer, recordTrace } from './cdpClient.mjs';
import { printLoad, readState } from './cli.mjs';
import {
  driveSwitches,
  openFiles,
  SWITCH_FLAGS,
  SWITCH_MARK,
  SWITCH_USAGE,
  switchDrive,
} from './drive.mjs';
import { median, switchWindows } from './summary.mjs';

const CATEGORIES = [
  'toplevel',
  'blink.user_timing',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'latencyInfo',
];
const ROLES = ['renderer', 'gpu', 'browser'];
/** After a click: a switch's work, its deferred effects included, falls within it. */
const WINDOW_MS = 1200;

const pad = (value, width) => String(value).padStart(width);
const row = (label, firstFrameMs, window) =>
  `${label.padEnd(8)}${pad(firstFrameMs, 8)}${ROLES.map((role) =>
    pad(`${window[role].busyMs} (${window[role].maxMs})`, 13),
  ).join('')}`;

export default {
  usage: SWITCH_USAGE,
  flags: SWITCH_FLAGS,
  async run(args) {
    const state = readState(args);
    const { steps, opens } = switchDrive(args);
    const session = await connectRenderer(state);
    await openFiles(session, opens);
    let switches;
    const events = await recordTrace(session, CATEGORIES, async () => {
      switches = await driveSwitches(session, steps);
    });
    const windows = switchWindows(events, { mark: SWITCH_MARK, windowMs: WINDOW_MS });
    if (windows.length !== switches.length) {
      throw new Error(
        `the trace holds ${windows.length} switch marks for ${switches.length} switches`,
      );
    }
    const traces = join(state.dir, 'traces');
    mkdirSync(traces, { recursive: true });
    const traceFile = join(traces, `switch-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(traceFile, JSON.stringify(events));

    console.log(
      `${state.mode} renderer; busy ms (longest task) in the ${WINDOW_MS} ms after each click`,
    );
    console.log(`${'switch'.padEnd(8)}${pad('frame', 8)}${ROLES.map((r) => pad(r, 13)).join('')}`);
    switches.forEach(({ label, firstFrameMs }, i) =>
      console.log(row(label, firstFrameMs, windows[i])),
    );
    console.log('median');
    for (const label of new Set(switches.map((s) => s.label))) {
      const at = switches.flatMap((s, i) => (s.label === label ? [i] : []));
      const mid = (pick) => median(at.map(pick));
      const window = Object.fromEntries(
        ROLES.map((role) => [
          role,
          {
            busyMs: mid((i) => windows[i][role].busyMs),
            maxMs: mid((i) => windows[i][role].maxMs),
          },
        ]),
      );
      console.log(
        row(
          label,
          mid((i) => switches[i].firstFrameMs),
          window,
        ),
      );
    }
    console.log(`trace: ${traceFile}`);
    printLoad();
  },
};
