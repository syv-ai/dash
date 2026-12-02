// perf down: quits the instance perf up started (Browser.close, so Dash's
// before-quit runs; its process group is killed after 10 s or once it is gone,
// for helpers left behind) and its Vite. The fixture stays for the next perf up.

import { browserClose } from '../cdp/client.mjs';
import { signalGroup, sleep } from '../instance/process.mjs';
import { printLoad, readState, writeState } from './cli.mjs';

const QUIT_MS = 10_000;

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export default {
  usage: '--dir <d>',
  flags: ['--dir'],
  async run(args) {
    const { pids, cdpPort, dir, ...state } = readState(args);
    const quit = pids.electron && (await browserClose(cdpPort));
    const deadline = Date.now() + QUIT_MS;
    while (quit && alive(pids.electron) && Date.now() < deadline) await sleep(200);
    const quitCleanly = quit && !alive(pids.electron);
    for (const pid of Object.values(pids)) signalGroup(pid, 'SIGTERM');
    await sleep(500);
    for (const pid of Object.values(pids)) signalGroup(pid, 'SIGKILL');
    writeState(dir, { ...state, cdpPort, pids: null });
    const killed = quitCleanly ? '' : ' (Electron had to be killed)';
    console.log(`perf: the instance in ${dir} is down${killed}`);
    printLoad();
  },
};
