import { describe, it, expect } from 'vitest';
import type { ActivityInfo, ActivityState } from '@shared/activity';
import type { Task } from '@shared/types';
import { groupAgentState, projectAgentState } from '../projectActivity';

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({ id, projectId: 'p', archivedAt: null, ...over }) as Task;
const states = (m: Record<string, ActivityState>): Record<string, ActivityInfo> =>
  Object.fromEntries(Object.entries(m).map(([id, state]) => [id, { state }]));

describe('projectAgentState', () => {
  it('shows nothing for a project whose only task is sleeping', () => {
    expect(projectAgentState([task('a')], states({ a: 'stopped' }))).toBeNull();
  });

  it('shows nothing for tasks that never ran', () => {
    expect(projectAgentState([task('a')], {})).toBeNull();
  });

  it('ignores a sleeping task beside a live one, which sits idle', () => {
    expect(projectAgentState([task('a'), task('b')], states({ a: 'stopped', b: 'idle' }))).toBe(
      'idle',
    );
  });

  it('surfaces the most urgent live state', () => {
    const tasks = [task('a'), task('b'), task('c')];
    expect(projectAgentState(tasks, states({ a: 'idle', b: 'busy', c: 'waiting' }))).toBe('needs');
    expect(projectAgentState(tasks, states({ a: 'error', b: 'busy', c: 'waiting' }))).toBe('fail');
  });
});

describe('groupAgentState', () => {
  const tasks = [task('main'), task('a'), task('b')];
  const of = (m: Record<string, ActivityState>, unseen: string[] = []) =>
    groupAgentState(tasks, states(m), new Set(unseen));

  it('says the most urgent state of a folded main task and the tasks under it', () => {
    expect(of({ main: 'idle', a: 'busy', b: 'waiting' })).toBe('needs');
    expect(of({ main: 'waiting', a: 'error' })).toBe('fail');
    expect(of({ main: 'stopped', a: 'busy' })).toBe('work');
  });

  it('says a turn under it ended unseen, but not over one that works', () => {
    expect(of({ main: 'idle', a: 'idle' }, ['a'])).toBe('done');
    expect(of({ main: 'busy', a: 'idle' }, ['a'])).toBe('work');
  });

  it('is asleep once all of them are', () => {
    expect(of({ main: 'stopped' })).toBe('asleep');
  });
});
