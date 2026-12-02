// What every perf command shares: the instance's state file, the machine's
// load, and how it ends.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const stateFile = (dir) => join(dir, 'perf.json');

/** The state `perf up` wrote in `--dir`; with `running`, refused unless the instance is up. */
export function readState(args, { running = true } = {}) {
  const dir = args.value('--dir');
  if (!dir) throw new Error('--dir <the folder perf up used> is required');
  const file = stateFile(resolve(dir));
  if (!existsSync(file))
    throw new Error(`no perf fixture in ${dir}: run pnpm perf up --dir ${dir}`);
  const state = JSON.parse(readFileSync(file, 'utf8'));
  if (running && !state.pids) throw new Error(`the instance in ${dir} is down: run pnpm perf up`);
  return { ...state, dir: resolve(dir) };
}

export function writeState(dir, state) {
  writeFileSync(stateFile(dir), `${JSON.stringify(state, null, 2)}\n`);
}

/** The load averages, printed beside every number: they only compare under the same load. */
export function printLoad() {
  const uptime = execFileSync('uptime', { encoding: 'utf8' }).trim();
  console.log(`load: ${uptime.slice(uptime.search(/load average/)) || uptime}`);
}

/** Run a command's body, exiting 1 with its message on an error (open sockets would keep Node up). */
export function command(body) {
  body().then(
    () => process.exit(0),
    (error) => {
      console.error(`perf: ${error.message}`);
      process.exit(1);
    },
  );
}
