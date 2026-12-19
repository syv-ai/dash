// perf up: builds the perf fixture in <dir>/fixture (once; a later perf up on
// the same dir reuses it), compiles main and starts Vite and Electron on free
// ports, detached, so the instance stays up for the other commands until perf
// down. --prod (the default) serves a production renderer (`vite build
// --minify false` into <dir>/renderer, `vite preview` at the dev URL; main is
// the same); --dev, Vite's dev server. --inspect opens main's inspector for
// perf profile --main. The ports and pids go to <dir>/perf.json.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pageLoaded } from '../cdp/client.mjs';
import { fixtureEnv } from '../instance/fixture.mjs';
import {
  buildMain,
  electronBin,
  freePort,
  ready,
  ROOT,
  signalGroup,
  start,
} from '../instance/process.mjs';
import { connectRenderer, runPage } from './cdpClient.mjs';
import { printLoad, readState, stateFile, writeState } from './cli.mjs';
import { buildPerfFixture } from './fixture.mjs';

const VITE = join(ROOT, 'node_modules/.bin/vite');
/** No project has a remote, so nothing asks Azure DevOps; a closed port answers at once. */
const NO_ADO = 'http://127.0.0.1:1';
const PROJECTS = 8;

/** The fixture's plan: the one in `previous` (refused if `--projects` asks another size), or a new one. */
function fixturePlan(args, dir, previous) {
  const count = args.number('--projects', previous?.plan.projects.length ?? PROJECTS);
  if (!previous) return buildPerfFixture(join(dir, 'fixture'), count);
  if (count !== previous.plan.projects.length) {
    throw new Error(
      `the fixture in ${dir} has ${previous.plan.projects.length} projects, not ${count}: use another --dir`,
    );
  }
  buildMain();
  return previous.plan;
}

export default {
  usage: '[--prod | --dev] [--dir <d>] [--projects 8] [--inspect]',
  flags: ['--prod', '--dev', '--dir', '--projects', '--inspect'],
  async run(args) {
    if (args.has('--prod') && args.has('--dev')) throw new Error('--prod or --dev, not both');
    const mode = args.has('--dev') ? 'dev' : 'prod';
    const dir = resolve(args.value('--dir') ?? mkdtempSync(join(tmpdir(), 'dash-perf-')));
    const previous = existsSync(stateFile(dir)) ? readState(args, { running: false }) : null;
    if (previous?.pids) {
      throw new Error(`an instance is up in ${dir}: pnpm perf down --dir ${dir} first`);
    }
    const plan = fixturePlan(args, dir, previous);
    const rendererDir = join(dir, 'renderer');
    if (mode === 'prod') {
      execFileSync(
        VITE,
        [
          'build',
          '--minify',
          'false',
          '--outDir',
          rendererDir,
          '--emptyOutDir',
          '--logLevel',
          'warn',
        ],
        { cwd: ROOT, stdio: 'inherit' },
      );
    }

    const [vitePort, cdpPort] = [await freePort(), await freePort()];
    const inspectPort = args.has('--inspect') ? await freePort() : null;
    const devUrl = `http://localhost:${vitePort}`;
    const state = { mode, plan, vitePort, cdpPort, inspectPort, devUrl, pids: {} };
    const children = [];
    const launch = (...spawnArgs) => {
      const child = start(...spawnArgs);
      children.push(child);
      state.pids[child.name] = child.pid;
      writeState(dir, state); // perf down finds what started even if the rest fails
      return child;
    };

    let rows;
    try {
      const port = ['--port', String(vitePort), '--strictPort'];
      const viteArgs = mode === 'prod' ? ['preview', '--outDir', rendererDir, ...port] : port;
      const vite = launch(dir, 'vite', VITE, viteArgs);
      await ready(vite, async () => (await fetch(devUrl)).ok);
      const electron = launch(
        dir,
        'electron',
        electronBin(),
        [
          'dist/main/main/entry.js',
          '--dev',
          `--remote-debugging-port=${cdpPort}`,
          ...(inspectPort ? [`--inspect=${inspectPort}`] : []),
        ],
        fixtureEnv(plan, devUrl, NO_ADO),
      );
      await ready(electron, () => pageLoaded(cdpPort, devUrl));
      const session = await connectRenderer(state);
      rows = await runPage(session, 'prepare');
      session.close();
    } catch (error) {
      for (const child of children) signalGroup(child.pid, 'SIGKILL');
      writeState(dir, { ...state, pids: null });
      throw new Error(`${error.message} (logs in ${dir})`);
    }
    for (const child of children) child.unref();
    const inspector = inspectPort ? `, main inspector ${inspectPort}` : '';
    console.log(`perf: a ${mode} instance is up in ${dir} (${rows} tasks listed)`);
    console.log(`  CDP ${cdpPort}, renderer ${devUrl}${inspector}`);
    console.log(`  logs: ${dir}/vite.log, ${dir}/electron.log`);
    console.log(`  touch ${plan.busyFile} to make every agent stream`);
    printLoad();
  },
};
