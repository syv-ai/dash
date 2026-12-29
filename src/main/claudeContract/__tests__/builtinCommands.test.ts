import { readFileSync } from 'fs';
import path from 'path';
import { expect, it } from 'vitest';
import { BUILTIN_AGENTS, BUILTIN_COMMANDS, EVERY_SESSIONS } from '../builtinCommands';

// `pnpm parity` records what a session on a new Claude Code has; a difference
// here is a command it added or dropped.
const recorded = (file: string) =>
  readFileSync(path.join(__dirname, '../screenReader/__tests__/screens', file), 'utf8')
    .trim()
    .split('\n');

/** In the session's list but not in its menu, by Claude Code's own choice, and the recording's own two. */
const NOT_IN_MENU = new Set([
  ...['__remote-workflow', 'agents', 'heapdump', 'keybindings-help', 'pro-trial-expired'],
  ...[
    'setup-bedrock',
    'setup-vertex',
    'workflow-launch-exec',
    'passes',
    'parity-lists',
    'parity-pane',
    'parity-pin',
  ],
]);

it('has every command the recorded session has', () => {
  const names = new Set(EVERY_SESSIONS.flatMap(({ name, aliases = [] }) => [name, ...aliases]));
  const missing = recorded('commands.txt').filter((n) => !names.has(n) && !NOT_IN_MENU.has(n));
  expect(missing).toEqual([]);
});

it('has none the recorded session lost', () => {
  const session = new Set(recorded('commands.txt'));
  const gone = EVERY_SESSIONS.filter(
    ({ name, aliases = [] }) => ![name, ...aliases].some((n) => session.has(n)),
  );
  expect(gone).toEqual([]);
});

it('names each command once', () => {
  const names = BUILTIN_COMMANDS.flatMap(({ name, aliases = [] }) => [name, ...aliases]);
  expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
});

it('has the agents the recorded @ list has', () => {
  const agents = recorded('mentions.rows.screen.txt').flatMap(
    (line) => /^\* (\S+) \(agent\)/.exec(line)?.[1] ?? [],
  );
  expect(BUILTIN_AGENTS.map(({ name }) => name).sort()).toEqual(agents.sort());
});
