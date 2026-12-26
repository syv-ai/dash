import { describe, expect, it } from 'vitest';
import { callState, lineCounts, shownPath, toolName } from '../toolLook';

it("names an MCP server's tool by its server", () => {
  expect(toolName('mcp__github__create_issue')).toBe('github: create issue');
  expect(toolName('Bash')).toBe('Bash');
});

it("shows a path from the task's folder, else from home, and a command as it is", () => {
  const shown = (title: string) => shownPath(title, '/Users/me/repo', '/Users/me');
  expect(shown('/Users/me/repo/src/a.ts')).toBe('src/a.ts');
  expect(shown('/Users/me/repo-two/a.ts')).toBe('~/repo-two/a.ts');
  expect(shown('npm test')).toBe('npm test');
});

it('counts the lines of every patch', () => {
  const patches = [
    { file: null, lines: ['+a', ' b', '-c'] },
    { file: 'x', lines: ['+d'] },
  ];
  expect(lineCounts(patches)).toEqual({ add: 2, del: 1 });
});

describe('callState', () => {
  it('runs only while the turn it is in does', () => {
    const waiting = { result: null, isOver: false };
    expect(callState(waiting, true)).toBe('running');
    expect(callState(waiting, false)).toBe('stopped');
    expect(callState({ result: null, isOver: true }, true)).toBe('stopped');
  });
});
