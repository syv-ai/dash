// pnpm perf:renders --dir <d>   (an instance up with perf:up --dev)
//
// Component renders per store update (page/renders.js): a runtime push
// (status line and limits), a paces-only change, token stats for another task
// and for the active one, and none (idle). Counts come from React's dev
// render measures, so only a dev renderer has them; and its counts include
// StrictMode's double renders.

import { connectRenderer, runPage } from './cdpClient.mjs';
import { cliArgs, command, printLoad, readState } from './cli.mjs';

command(async () => {
  const state = readState(cliArgs(['--dir']));
  if (state.mode !== 'dev') throw new Error('perf:renders needs a dev renderer: perf:up --dev');
  const session = await connectRenderer(state);
  const { activeTask, ...updates } = await runPage(session, 'renders');
  console.log(
    `dev renderer; component renders in the 500 ms after each update (active task ${activeTask})`,
  );
  for (const [update, { renders, top }] of Object.entries(updates)) {
    console.log(`${update.padEnd(22)}${String(renders).padStart(6)}  ${top}`);
  }
  printLoad();
});
