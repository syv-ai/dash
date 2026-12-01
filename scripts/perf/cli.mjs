// What every perf command shares: its flags, the instance's state file, the
// machine's load, and how it ends.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The command line as flags, each with the values after it up to the next
 * flag (`--pairs 3,4 3,2`). A flag outside `known` is refused.
 */
export function cliArgs(known, argv) {
  const byFlag = new Map();
  let current = null;
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      if (!known.includes(arg)) throw new Error(`unknown flag ${arg} (known: ${known.join(' ')})`);
      current = arg;
      byFlag.set(arg, byFlag.get(arg) ?? []);
    } else if (current) byFlag.get(current).push(arg);
    else throw new Error(`unexpected argument ${arg}`);
  }
  return {
    has: (flag) => byFlag.has(flag),
    list: (flag) => byFlag.get(flag) ?? [],
    value: (flag, fallback) => byFlag.get(flag)?.[0] ?? fallback,
    /** The flag's value as a positive integer, `fallback` without the flag; refuses anything else. */
    number: (flag, fallback) => {
      const text = byFlag.get(flag)?.[0];
      if (!byFlag.has(flag)) return fallback;
      if (!/^[1-9]\d*$/.test(text))
        throw new Error(`${flag} takes a positive integer (got ${text ?? 'nothing'})`);
      return Number(text);
    },
  };
}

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

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Signal the process group perf up started `pid` as (detached: its pid is the group's). */
export function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    /* already gone */
  }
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
