// perf footprint: memory per process kind of the instance: Electron's main
// and its direct children (renderer, GPU, utilities, and any program main
// runs), summed per kind. macOS reads phys_footprint (`footprint`), what
// Activity Monitor shows as Memory; elsewhere RSS, which counts shared pages
// in each process and so overstates; the output says which.
//
// Measured with the window rendering as if in front, whether it is covered or
// not: a CDP session makes a hidden window render (client.mjs's `connect`),
// and the GPU keeps what it took for a while after the session ends, so a
// reading without one depends on which command ran before. A window that
// starts to render takes the GPU about two seconds to settle, through a spike
// of a few hundred MB; of SAMPLES passes after that, the one with the median
// total leaves out the second-long spikes it has on its own.

import { execFileSync } from 'node:child_process';
import { sleep } from '../instance/process.mjs';
import { connectRenderer } from './cdpClient.mjs';
import { printLoad, readState } from './cli.mjs';
import { footprintMb, processKind } from './summary.mjs';

const onMac = process.platform === 'darwin';
/** From the session's start to the first pass: the GPU's settling as the window starts to render. */
const SETTLE_MS = 3000;
const SAMPLES = 5;
/** Between passes: a GPU spike lasts about a second, so it reaches at most two of them. */
const SAMPLE_GAP_MS = 1000;

/** Every process as { pid, ppid, rssMb, command }. */
function processes() {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, rss, command]) => ({ pid: +pid, ppid: +ppid, rssMb: rss / 1024, command }));
}

function memoryMb({ pid, rssMb }) {
  if (!onMac) return rssMb;
  try {
    const output = execFileSync('footprint', ['--noCategories', '-p', String(pid)], {
      encoding: 'utf8',
    });
    return footprintMb(output);
  } catch {
    return null; // exited since ps listed it
  }
}

/** One pass: MB per process kind of the Electron at `pid` and its children, with each kind's process count. */
function sample(pid) {
  const all = processes();
  const main = all.find((p) => p.pid === pid);
  if (!main) throw new Error(`Electron (pid ${pid}) is not running`);
  const kinds = new Map();
  for (const proc of [main, ...all.filter((p) => p.ppid === main.pid)]) {
    const kind = proc === main ? 'main' : processKind(proc.command);
    const mb = memoryMb(proc);
    if (mb === null) continue;
    const entry = kinds.get(kind) ?? { mb: 0, count: 0 };
    kinds.set(kind, { mb: entry.mb + mb, count: entry.count + 1 });
  }
  return { kinds, all };
}

export default {
  usage: '--dir <d>',
  flags: ['--dir'],
  async run(args) {
    const state = readState(args);
    const session = await connectRenderer(state);
    const passes = [];
    try {
      for (let i = 0; i < SAMPLES; i++) {
        await sleep(i === 0 ? SETTLE_MS : SAMPLE_GAP_MS);
        passes.push(sample(state.pids.electron));
      }
    } finally {
      session.close();
    }
    // The pass with the median total, whole: its rows add up to its total.
    const totalOf = (pass) => [...pass.kinds.values()].reduce((sum, k) => sum + k.mb, 0);
    const { kinds, all } = [...passes].sort((x, y) => totalOf(x) - totalOf(y))[
      Math.floor(passes.length / 2)
    ];
    const attached = all.filter((p) => p.command.includes(`${state.plan.claudeBin} attach`)).length;

    const measure = onMac
      ? 'phys_footprint'
      : 'RSS (no footprint off macOS; overstates shared pages)';
    console.log(
      `${state.mode} renderer, the window rendering as if in front; ${measure} MB, the pass with the median total of ${SAMPLES}`,
    );
    const rows = [...kinds].sort((x, y) => y[1].mb - x[1].mb);
    for (const [kind, { mb, count }] of rows) {
      const many = count > 1 ? ` (${count} processes)` : '';
      console.log(`${kind.padEnd(44)}${mb.toFixed(0).padStart(7)}${many}`);
    }
    console.log(`${'total'.padEnd(44)}${totalOf({ kinds }).toFixed(0).padStart(7)}`);
    console.log(`agent terminals attached (stub clients): ${attached}`);
    printLoad();
  },
};
