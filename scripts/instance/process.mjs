// The processes a Dash instance of its own runs as, for smoke and perf: main
// compiled, Vite and Electron each started in its own process group on a free
// port, polled until up, and signalled as a group.

import { execFileSync, spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruneDist } from '../build/pruneDist.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const START_MS = 60_000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The Electron binary (the `electron` package's export, from Node). */
export const electronBin = () => createRequire(import.meta.url)('electron');

/** Compile main into dist/main, which an instance and seedDb.cjs run. */
export function buildMain() {
  pruneDist();
  execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.main.json'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

/** A port nothing listens on now (the OS's pick). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export const hasExited = (child) => child.exitCode !== null || child.signalCode !== null;

/** Poll `probe` until it resolves truthy; throws if `child` exits first or after START_MS. */
export async function ready(child, probe) {
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    if (hasExited(child)) throw new Error(`${child.name} exited before it was up`);
    if (await probe().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`${child.name} did not start within ${START_MS / 1000}s`);
}

/** `command` in its own process group, its output in `<root>/<name>.log`. */
export function start(root, name, command, args, env = process.env) {
  const log = join(root, `${name}.log`);
  const fd = openSync(log, 'w');
  const child = spawn(command, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd] });
  return Object.assign(child, { name, log });
}

/** Signal the process group `start` began as `pid` (detached: its pid is the group's). */
export function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    /* already gone */
  }
}
