// A dev instance of its own on a fresh fixture (fixture.mjs), on free ports
// beside your own Dash.
//
//   pnpm smoke:fixture <dir>     build one in <dir> (new or empty) and keep it up until Ctrl-C
//
// `pnpm smoke --fresh` starts one in a temporary folder and removes it after
// a passing run (cdp.mjs). Ctrl-C stops either and keeps the folder.

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture, electronBin, fixtureEnv, ROOT } from './fixture.mjs';

const START_MS = 60_000;
const STOP_MS = 5_000;
/** Dash's before-quit cleanup gives up after 8s (main.ts), so it is done by then. */
const QUIT_MS = 10_000;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/** A port nothing listens on now (the OS's pick). */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const hasExited = (child) => child.exitCode !== null || child.signalCode !== null;

/** Poll `probe` until it resolves truthy; throws if `child` exits first or after START_MS. */
async function ready(child, probe) {
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    if (hasExited(child)) throw new Error(`${child.name} exited before it was up`);
    if (await probe().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${child.name} did not start within ${START_MS / 1000}s`);
}

/** `command` in its own process group, its output in `<root>/<name>.log`. */
function start(root, name, command, args, env = process.env) {
  const log = join(root, `${name}.log`);
  const fd = openSync(log, 'w');
  const child = spawn(command, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd] });
  return Object.assign(child, { name, log });
}

/** Whether `child` has exited, waiting for it up to `ms` (or for good). */
const exited = (child, ms) =>
  hasExited(child)
    ? Promise.resolve(true)
    : new Promise((resolve) => {
        const timer = ms === undefined ? undefined : setTimeout(() => resolve(false), ms);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });

/** Signal `child`'s process group. */
function signalGroup(child, name) {
  try {
    process.kill(-child.pid, name);
  } catch {
    /* already gone */
  }
}

/** SIGTERM `child`'s process group, SIGKILL after STOP_MS; resolves once it has exited. */
async function end(child) {
  signalGroup(child, 'SIGTERM');
  if (!(await exited(child, STOP_MS))) signalGroup(child, 'SIGKILL');
  await exited(child);
}

/** Send CDP's Browser.close to the browser target; false without CDP (not up yet, or gone). */
async function browserClose(cdpPort) {
  try {
    const { webSocketDebuggerUrl } = await (
      await fetch(`http://127.0.0.1:${cdpPort}/json/version`)
    ).json();
    const socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    socket.send(JSON.stringify({ id: 1, method: 'Browser.close' })); // Electron closes the socket as it exits
    return true;
  } catch {
    return false;
  }
}

/** Resolves once CDP lists no page (or is gone), or after `ms`. */
async function pageClosed(cdpPort, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      if (!targets.some((t) => t.type === 'page')) return;
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Quit Electron so Dash's before-quit runs. Browser.close starts the quit; the
 * window closes once before-quit's cleanup is done and it quits again, but
 * Electron then idles instead of exiting, so a second Browser.close ends it.
 * `end` is the fallback. (SIGTERM runs before-quit too, then idles the same way.)
 */
async function quit(child, cdpPort) {
  if (await browserClose(cdpPort)) {
    await pageClosed(cdpPort, QUIT_MS);
    await browserClose(cdpPort);
  }
  if (!(await exited(child, STOP_MS))) await end(child);
  signalGroup(child, 'SIGKILL'); // helpers it left behind
}

/** `root` for `dir`, new or empty, or a new temporary folder without one. */
function rootFolder(dir) {
  if (!dir) return realpathSync(mkdtempSync(join(tmpdir(), 'dash-smoke-')));
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(`${dir} is not empty: a fixture starts from an empty folder`);
  }
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

/**
 * Build a fixture in `dir` (or a temporary folder) and start Vite and Electron
 * on it. Resolves with the CDP port, the dev URL and `stop`, which ends both
 * and then removes a temporary folder unless `keep` (a failed run keeps it,
 * logs and all; `dir` always stays). SIGINT, SIGTERM or SIGHUP stops and keeps it.
 */
export async function launchFresh({ dir } = {}) {
  const root = rootFolder(dir);
  const children = [];
  let stopping = null;
  const early = [];

  const stop = ({ keep = false } = {}) =>
    (stopping ??= (async () => {
      for (const signal of SIGNALS) process.off(signal, onSignal);
      await Promise.all(children.map((child) => child.stop()));
      for (const { name, how, log } of early) {
        console.log(`smoke: ${name} exited early (${how}): see ${log}`);
      }
      if (keep || dir) console.log(`smoke: the fixture and its logs stay in ${root}`);
      else rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    })());
  function onSignal() {
    void stop({ keep: true }).finally(() => process.exit(130));
  }
  for (const signal of SIGNALS) process.on(signal, onSignal);

  /** Record `child`'s early exit, and how `stop` ends it. */
  const track = (child, stopChild) => {
    child.stop = () => stopChild(child);
    child.once('exit', (code, signal) => {
      if (!stopping)
        early.push({ name: child.name, how: signal ?? `code ${code}`, log: child.log });
    });
    children.push(child);
    return child;
  };

  try {
    const plan = buildFixture(join(root, 'fixture'));
    const [vitePort, cdpPort] = [await freePort(), await freePort()];
    const devUrl = `http://localhost:${vitePort}`;

    const vite = track(
      start(root, 'vite', join(ROOT, 'node_modules/.bin/vite'), [
        '--port',
        String(vitePort),
        '--strictPort',
      ]),
      end,
    );
    await ready(vite, async () => (await fetch(devUrl)).ok);

    const electron = track(
      start(
        root,
        'electron',
        electronBin(),
        ['dist/main/main/entry.js', '--dev', `--remote-debugging-port=${cdpPort}`],
        fixtureEnv(plan, devUrl),
      ),
      (child) => quit(child, cdpPort),
    );
    await ready(electron, async () => {
      const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      return targets.some((t) => t.type === 'page' && t.url.startsWith(devUrl));
    });
    console.log(`smoke: an instance on CDP port ${cdpPort}, dev URL ${devUrl} (${root})`);
    return { port: String(cdpPort), devUrl, stop };
  } catch (error) {
    await stop({ keep: true });
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: pnpm smoke:fixture <dir>');
    process.exit(2);
  }
  const { port } = await launchFresh({ dir: resolve(dir) });
  console.log(`smoke: up until Ctrl-C; check it with pnpm smoke --port ${port}`);
  setInterval(() => {}, 1 << 30); // the signal handler ends it
}
