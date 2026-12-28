import { describe, expect, it } from 'vitest';
import { answersLine, callState, lineCounts, planTitle, shownPath, toolName } from '../toolLook';

it("names an MCP server's tool by its server", () => {
  expect(toolName('mcp__github__create_issue')).toBe('github: create issue');
  expect(toolName('Bash')).toBe('Bash');
});

it('puts what was asked on one line, with each answer once there is one', () => {
  const questions = [
    { name: 'Colour', text: 'Which colour?' },
    { name: 'Sizes', text: 'Which sizes?' },
  ];
  expect(answersLine(questions, [])).toBe('Colour · Sizes');
  const answer = { question: 'Which colour?', text: 'Red', note: null };
  expect(answersLine(questions, [answer])).toBe('Colour: Red · Sizes');
});

it('calls a plan by its first heading, or its first line', () => {
  expect(planTitle('Some words\n\n## Replay plan\n1. Do it')).toBe('Replay plan');
  expect(planTitle('\nJust do it\nthen test')).toBe('Just do it');
});

it("shows a path from the task's folder, else from home, and a command as it is", () => {
  const shown = (title: string) => shownPath(title, '/Users/me/repo', '/Users/me');
  expect(shown('/Users/me/repo/src/a.ts')).toBe('src/a.ts');
  expect(shown('/Users/me/repo-two/a.ts')).toBe('~/repo-two/a.ts');
  expect(shown('npm test')).toBe('npm test');
});

it('adds up the lines of every patch', () => {
  const patches = [
    { file: null, lines: [], add: 1, del: 1, at: null },
    { file: 'x', lines: [], add: 1, del: 0, at: null },
  ];
  expect(lineCounts(patches)).toEqual({ add: 2, del: 1 });
});

describe('callState', () => {
  it('runs only while the turn it is in does', () => {
    const waiting = { result: null, isOver: false, task: null };
    const inTurn = { isLive: true, isAwake: true };
    expect(callState(waiting, inTurn)).toBe('running');
    expect(callState(waiting, { ...inTurn, isLive: false })).toBe('stopped');
    expect(callState({ ...waiting, isOver: true }, inTurn)).toBe('stopped');
  });

  it('runs on in the background past its turn, but not past its session', () => {
    const launched = { result: null, isOver: true, task: 'running' as const };
    expect(callState(launched, { isLive: false, isAwake: true })).toBe('running');
    expect(callState(launched, { isLive: false, isAwake: false })).toBe('stopped');
    expect(callState({ ...launched, task: 'failed' }, { isLive: false, isAwake: false })).toBe(
      'failed',
    );
  });
});
