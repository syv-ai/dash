// perf footprint: memory per process kind of the instance: Electron's main
// and its direct children (renderer, GPU, utilities, and any program main
// runs), summed per kind. macOS reads phys_footprint (`footprint`), what
// Activity Monitor shows as Memory; elsewhere RSS, which counts shared pages
// in each process and so overstates; the output says which.

import { execFileSync } from 'node:child_process';
import { printLoad, readState } from './cli.mjs';
import { footprintMb, processKind } from './summary.mjs';

const onMac = process.platform === 'darwin';

/** Every process as { pid, ppid, rssMb, command }. */
function processes() {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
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

export default {
  usage: '--dir <d>',
  flags: ['--dir'],
  async run(args) {
    const state = readState(args);
    const all = processes();
    const main = all.find((p) => p.pid === state.pids.electron);
    if (!main) throw new Error(`Electron (pid ${state.pids.electron}) is not running`);
    const kinds = new Map();
    for (const proc of [main, ...all.filter((p) => p.ppid === main.pid)]) {
      const kind = proc === main ? 'main' : processKind(proc.command);
      const mb = memoryMb(proc);
      if (mb === null) continue;
      const entry = kinds.get(kind) ?? { mb: 0, count: 0 };
      kinds.set(kind, { mb: entry.mb + mb, count: entry.count + 1 });
    }
    const attached = all.filter((p) => p.command.includes(`${state.plan.claudeBin} attach`)).length;

    const measure = onMac
      ? 'phys_footprint'
      : 'RSS (no footprint off macOS; overstates shared pages)';
    console.log(`${state.mode} renderer; ${measure} MB`);
    const rows = [...kinds].sort((a, b) => b[1].mb - a[1].mb);
    for (const [kind, { mb, count }] of rows) {
      const many = count > 1 ? ` (${count} processes)` : '';
      console.log(`${kind.padEnd(44)}${mb.toFixed(0).padStart(7)}${many}`);
    }
    const total = rows.reduce((sum, [, { mb }]) => sum + mb, 0);
    console.log(`${'total'.padEnd(44)}${total.toFixed(0).padStart(7)}`);
    console.log(`agent terminals attached (stub clients): ${attached}`);
    printLoad();
  },
};
