// perf type: key latency, key press to presented frame (the trace's
// EventLatency), p50, p90 and max per event type: typed into a bare <input>
// for the baseline, then into the active task's terminal (whose line is
// cleared after). `touch <fixture>/busy` first to measure it while every
// agent streams.

import { sleep } from '../instance/process.mjs';
import { connectRenderer, recordTrace, runPage } from './cdpClient.mjs';
import { printLoad, readState } from './cli.mjs';
import { keyLatency } from './summary.mjs';

const CATEGORIES = ['latencyInfo', 'input', 'toplevel', 'devtools.timeline'];
const TEXT = 'echo hello world from the perf harness ok ';
const CLEAR_LINE = { key: 'u', code: 'KeyU', modifiers: 2, windowsVirtualKeyCode: 85 };
/** A brisk typist's pace. */
const INTERVAL_MS = 120;

export default {
  usage: '--dir <d> [--keys 40]',
  flags: ['--dir', '--keys'],
  async run(args) {
    const state = readState(args);
    const keys = args.number('--keys', 40);
    const session = await connectRenderer(state);
    const key = (type, params) => session.send('Input.dispatchKeyEvent', { type, ...params });

    console.log(`${state.mode} renderer; ${keys} keys ${INTERVAL_MS} ms apart, key → frame ms`);
    for (const target of ['input', 'terminal']) {
      const focused = await runPage(session, 'focus', { target });
      if (!focused) throw new Error(`could not focus the ${target}`);
      const events = await recordTrace(session, CATEGORIES, async () => {
        for (let i = 0; i < keys; i++) {
          const char = TEXT[i % TEXT.length];
          await key('keyDown', { text: char, key: char, unmodifiedText: char });
          await key('keyUp', { key: char });
          await sleep(INTERVAL_MS);
        }
      });
      if (target === 'terminal') {
        await key('rawKeyDown', CLEAR_LINE);
        await key('keyUp', CLEAR_LINE);
      } else await runPage(session, 'focus', { target: 'release' });
      for (const [type, q] of Object.entries(keyLatency(events))) {
        const f = (v) => v.toFixed(1);
        console.log(
          `${focused.padEnd(26)}${type.padEnd(16)} n ${q.n}  p50 ${f(q.p50)}  p90 ${f(q.p90)}  max ${f(q.max)}`,
        );
      }
    }
    printLoad();
  },
};
