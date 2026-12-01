// pnpm perf:profile --dir <d> --pairs 3,4 [… as perf:switch] [--main] [--top 25]
//                   [--callers <regex> [--depth 6]]
//
// A sampled CPU profile of the renderer (or with --main, of main, on an
// instance started with perf:up --inspect) while the switches run. Prints the
// top frames by self time, by script and inclusive; --callers, the stacks that
// lead to the frames matching <regex>. The .cpuprofile is kept in <d>/traces/.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectMain, connectRenderer, recordProfile } from './cdpClient.mjs';
import { cliArgs, command, printLoad, readState } from './cli.mjs';
import { driveSwitches, openFiles, SWITCH_FLAGS, switchDrive } from './drive.mjs';
import { profileCallers, profileTables } from './summary.mjs';

const table = (title, rows) => {
  console.log(`--- ${title}`);
  for (const [name, ms] of rows) console.log(`${String(ms).padStart(7)} ms  ${name}`);
};

command(async () => {
  const args = cliArgs([...SWITCH_FLAGS, '--main', '--top', '--callers', '--depth']);
  const state = readState(args);
  const { steps, opens, gapMs } = switchDrive(args);
  const renderer = await connectRenderer(state);
  const profiled = args.has('--main') ? await connectMain(state) : renderer;
  await openFiles(renderer, opens);
  let switches;
  const profile = await recordProfile(profiled, async () => {
    switches = await driveSwitches(renderer, steps, gapMs);
  });
  const traces = join(state.dir, 'traces');
  mkdirSync(traces, { recursive: true });
  const target = args.has('--main') ? 'main' : 'renderer';
  const file = join(
    traces,
    `${target}-${new Date().toISOString().replace(/[:.]/g, '-')}.cpuprofile`,
  );
  writeFileSync(file, JSON.stringify(profile));

  const tables = profileTables(profile, args.number('--top', 25));
  console.log(
    `${state.mode} renderer; ${target} profile over ${switches.length} switches (${switches
      .map((s) => s.label)
      .join(' ')}): ${tables.totalMs} ms, busy ${tables.busyMs} ms`,
  );
  table('self', tables.self);
  table('self by script', tables.byFile);
  table('inclusive', tables.inclusive);
  const callers = args.value('--callers');
  if (callers) {
    table(
      `callers of /${callers}/`,
      profileCallers(profile, new RegExp(callers), args.number('--depth', 6)),
    );
  }
  console.log(`profile: ${file}`);
  printLoad();
});
