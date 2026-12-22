// A dev instance of its own on a fresh fixture (fixture.mjs), on free ports
// beside your own Dash.
//
//   pnpm smoke:fixture <dir>     build one in <dir> (new or empty) and keep it up until Ctrl-C
//
// `pnpm smoke --fresh` starts one in a temporary folder and removes it after
// a passing run (cdp.mjs). Ctrl-C stops either and keeps the folder.

import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserClose, pageLoaded } from '../cdp/client.mjs';
import { emptyFixtureFolder, fixtureEnv } from '../instance/fixture.mjs';
import {
  electronBin,
  freePort,
  hasExited,
  ready,
  ROOT,
  signalGroup,
  start,
} from '../instance/process.mjs';
import { startFakeAdo } from './fakeAdo.mjs';
import { buildFixture } from './fixture.mjs';

const STOP_MS = 5_000;
/**
 * Dash's before-quit cleanup gives up after 8s (main.ts); Electron's teardown
 * after it took 8s at a load average of 80. A quit that never goes through
 * is told by Dash's log, not by this wait, so it can be long.
 */
const QUIT_MS = 30_000;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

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

/** SIGTERM `child`'s process group, SIGKILL after STOP_MS; resolves once it has exited. */
async function end(child) {
  signalGroup(child.pid, 'SIGTERM');
  if (!(await exited(child, STOP_MS))) signalGroup(child.pid, 'SIGKILL');
  await exited(child);
}

/** The line main.ts logs once its quit has gone through to Electron. */
const QUIT_THROUGH = /\[main\] quit: through in (\d+)ms/;

/**
 * Quit Electron through Browser.close, so Dash's before-quit runs. Resolves
 * with `exitMs`, how long it took to exit (null when it did not within
 * QUIT_MS and `end` had to), and `ownMs`, how long Dash's own part took by
 * its log, from before-quit to Electron's will-quit (null when its quit never
 * went through).
 */
async function quit(child, cdpPort) {
  const start = Date.now();
  const gone = (await browserClose(cdpPort)) && (await exited(child, QUIT_MS));
  const exitMs = gone ? Date.now() - start : null;
  if (!gone) await end(child);
  signalGroup(child.pid, 'SIGKILL'); // helpers it left behind
  const through = readFileSync(child.log, 'utf8').match(QUIT_THROUGH);
  return { exitMs, ownMs: through ? Number(through[1]) : null };
}

/** `root` for `dir`, new or empty, or a new temporary folder without one. */
const rootFolder = (dir) =>
  dir ? emptyFixtureFolder(dir) : realpathSync(mkdtempSync(join(tmpdir(), 'dash-smoke-')));

/**
 * Build a fixture in `dir` (or a temporary folder) and start Vite and Electron
 * on it. Resolves with the CDP port, the dev URL, `quit`, which quits Electron
 * and resolves with its timings (`quit` above), and `stop`, which ends both
 * and then removes a temporary folder unless `keep` (a failed run keeps it,
 * logs and all; `dir` always stays). SIGINT, SIGTERM or SIGHUP stops and
 * keeps it.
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

  /** Record `child`'s early exit, and how `stop` ends it (once). */
  const track = (child, stopChild) => {
    let stopped = null;
    child.stop = () => (stopped ??= stopChild(child));
    child.once('exit', (code, signal) => {
      if (!stopped) early.push({ name: child.name, how: signal ?? `code ${code}`, log: child.log });
    });
    children.push(child);
    return child;
  };

  try {
    const plan = buildFixture(join(root, 'fixture'));
    const ado = await startFakeAdo({ checkout: plan.projects[2].path });
    children.push({ stop: ado.close });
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
        fixtureEnv(plan, devUrl, ado.origin),
      ),
      (child) => quit(child, cdpPort),
    );
    await ready(electron, () => pageLoaded(cdpPort, devUrl));
    console.log(`smoke: an instance on CDP port ${cdpPort}, dev URL ${devUrl} (${root})`);
    return { port: String(cdpPort), devUrl, plan, quit: electron.stop, stop };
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
