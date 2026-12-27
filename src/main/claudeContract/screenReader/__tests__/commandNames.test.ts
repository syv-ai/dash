import { expect, it } from 'vitest';
import {
  HELP_COMMAND,
  SIDE_QUESTION_COMMAND,
  TASKS_COMMAND,
  USAGE_COMMANDS,
} from '@shared/conversation/commandNames';
import { BUILTIN_COMMANDS } from '@main/claudeContract/builtinCommands';

it("the commands Dash names are Claude Code's", () => {
  const known = BUILTIN_COMMANDS.flatMap(({ name, aliases = [] }) => [name, ...aliases]);
  const named = [...USAGE_COMMANDS, HELP_COMMAND, SIDE_QUESTION_COMMAND, TASKS_COMMAND];
  expect(named.filter((name) => !known.includes(name.slice(1)))).toEqual([]);
});
