// `pnpm smoke --fresh`: a dev instance of its own on a fresh fixture
// (fixture.mjs), on free ports beside your own Dash, gone again after the run.

import { spawn } from 'node:child_process';
import { mkdtempSync, openSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFixture, electronBin, fixtureEnv, ROOT } from './fixture.mjs';

const START_MS = 60_000;
const STOP_MS = 5_000;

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

/** Poll `probe` until it resolves truthy; throws `what` after START_MS. */
async function ready(what, probe) {
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    if (await probe().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${what} did not start within ${START_MS / 1000}s`);
}

/** `command` in its own process group, its output in `<root>/<name>.log`. */
function start(root, name, command, args, env = process.env) {
  const log = openSync(join(root, `${name}.log`), 'w');
  return spawn(command, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', log, log] });
}

/** SIGTERM `child`'s process group, SIGKILL after STOP_MS; resolves once it has exited. */
function end(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const signal = (name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      /* already gone */
    }
  };
  signal('SIGTERM');
  const timer = setTimeout(() => signal('SIGKILL'), STOP_MS);
  return exited.finally(() => clearTimeout(timer));
}

/**
 * Build a fixture in a temporary folder and start Vite and Electron on it.
 * Resolves with the CDP port and `stop`, which ends both and then removes
 * the folder unless `keep` (a failed run keeps it, logs and all).
 */
export async function launchFresh() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dash-smoke-')));
  const children = [];
  const stop = async ({ keep = false } = {}) => {
    await Promise.all(children.map(end));
    if (keep) console.log(`smoke: the fixture and its logs stay in ${root}`);
    else rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    const plan = buildFixture(join(root, 'fixture'));
    const [vitePort, cdpPort] = [await freePort(), await freePort()];
    const devUrl = `http://localhost:${vitePort}`;

    children.push(
      start(root, 'vite', join(ROOT, 'node_modules/.bin/vite'), [
        '--port',
        String(vitePort),
        '--strictPort',
      ]),
    );
    await ready('vite', async () => (await fetch(devUrl)).ok);

    const env = { ...process.env, ...fixtureEnv(plan), DASH_DEV_URL: devUrl };
    delete env.ELECTRON_RUN_AS_NODE;
    children.push(
      start(
        root,
        'electron',
        electronBin(),
        ['dist/main/main/entry.js', '--dev', `--remote-debugging-port=${cdpPort}`],
        env,
      ),
    );
    await ready('electron', async () => {
      const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      return targets.some((t) => t.type === 'page' && t.url.startsWith(devUrl));
    });
    console.log(`smoke: a fresh instance on CDP port ${cdpPort} (${root})`);
    return { port: String(cdpPort), stop };
  } catch (error) {
    await stop({ keep: true });
    throw error;
  }
}
