// perf profile: a sampled CPU profile of the renderer (or with --main, of
// main, on an instance started with perf up --inspect) while perf switch's
// switches run. Prints the top frames by self time, by script and inclusive;
// --callers, the stacks (CALLER_DEPTH script frames) that lead to the frames
// matching <regex>. The .cpuprofile is kept in <d>/traces/.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectMain, connectRenderer, recordProfile } from './cdpClient.mjs';
import { printLoad, readState } from './cli.mjs';
import { driveSwitches, openFiles, SWITCH_FLAGS, SWITCH_USAGE, switchDrive } from './drive.mjs';
import { profileCallers, profileTables } from './summary.mjs';

const CALLER_DEPTH = 6;

const table = (title, rows) => {
  console.log(`--- ${title}`);
  for (const [name, ms] of rows) console.log(`${String(ms).padStart(7)} ms  ${name}`);
};

export default {
  usage: `${SWITCH_USAGE} [--main] [--top 25] [--callers <regex>]`,
  flags: [...SWITCH_FLAGS, '--main', '--top', '--callers'],
  async run(args) {
    const state = readState(args);
    const { steps, opens } = switchDrive(args);
    const renderer = await connectRenderer(state);
    const profiled = args.has('--main') ? await connectMain(state) : renderer;
    await openFiles(renderer, opens);
    let switches;
    const profile = await recordProfile(profiled, async () => {
      switches = await driveSwitches(renderer, steps);
    });
    const traces = join(state.dir, 'traces');
    mkdirSync(traces, { recursive: true });
    const target = args.has('--main') ? 'main' : 'renderer';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = join(traces, `${target}-${stamp}.cpuprofile`);
    writeFileSync(file, JSON.stringify(profile));

    const tables = profileTables(profile, args.number('--top', 25));
    const labels = switches.map((s) => s.label).join(' ');
    console.log(
      `${state.mode} renderer; ${target} profile over ${switches.length} switches (${labels}): ${tables.totalMs} ms, busy ${tables.busyMs} ms`,
    );
    table('self', tables.self);
    table('self by script', tables.byFile);
    table('inclusive', tables.inclusive);
    const callers = args.value('--callers');
    if (callers) {
      table(`callers of /${callers}/`, profileCallers(profile, new RegExp(callers), CALLER_DEPTH));
    }
    console.log(`profile: ${file}`);
    printLoad();
  },
};
