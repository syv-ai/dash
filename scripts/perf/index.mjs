// pnpm perf <command> [flags]: the perf commands (README.md beside this file).
// Only the commands below run; anything else prints the usage.

import { cliArgs } from '../instance/cliArgs.mjs';
import { command } from './cli.mjs';
import down from './down.mjs';
import footprint from './footprint.mjs';
import profile from './profile.mjs';
import switchCommand from './switch.mjs';
import type from './type.mjs';
import up from './up.mjs';

const COMMANDS = { up, switch: switchCommand, profile, type, footprint, down };

const [name, ...argv] = process.argv.slice(2).filter((arg) => arg !== '--'); // pnpm's separator
const chosen = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
if (!chosen) {
  if (name) console.error(`perf: no command ${name}`);
  console.error('usage:');
  for (const [each, { usage }] of Object.entries(COMMANDS)) {
    console.error(`  pnpm perf ${each} ${usage}`);
  }
  process.exit(2);
}
command(() => chosen.run(cliArgs(chosen.flags, argv)));
