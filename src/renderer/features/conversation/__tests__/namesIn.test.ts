import { expect, it } from 'vitest';
import { namesIn } from '../namesIn';

const found = (text: string) =>
  namesIn(text).map(({ start, end, kind }) => [kind, text.slice(start, end)]);

it('finds a command only where Claude Code runs one: at the start, or after others there', () => {
  expect(found('/ship-it /tools:deploy prod /not')).toEqual([
    ['command', '/ship-it'],
    ['command', '/tools:deploy'],
  ]);
  expect(found('/srv:greet (MCP) Ada')).toEqual([['command', '/srv:greet (MCP)']]);
  expect(found('run /ship-it')).toEqual([]);
  expect(found('/usr/bin/env is a path')).toEqual([]);
});

it("finds what an @ names, without the sentence's own marks", () => {
  expect(found('see @src/a.ts, (@b.md) and @"my notes.md". Not a@b.c')).toEqual([
    ['path', '@src/a.ts'],
    ['path', '@"my notes.md"'],
  ]);
  expect(found('/ship-it @src/a.ts')).toEqual([
    ['command', '/ship-it'],
    ['path', '@src/a.ts'],
  ]);
  expect(found('ask @"reviewer (agent)" or @agent-reviewer')).toEqual([
    ['agent', '@"reviewer (agent)"'],
    ['agent', '@agent-reviewer'],
  ]);
});

it('reads the lines written after a file', () => {
  expect(namesIn('@src/a.ts#L5-10')).toEqual([
    { start: 0, end: 15, kind: 'path', path: 'src/a.ts', line: 5 },
  ]);
});
