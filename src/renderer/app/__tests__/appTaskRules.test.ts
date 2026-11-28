import { describe, expect, it } from 'vitest';
import type { Task } from '@shared/types';
import { cycledTaskId, rotationTasksOf } from '../appTaskRules';

const task = (id: string, projectId = 'p1', over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId,
    name: `name-${id}`,
    branch: 'b',
    path: `/p/${projectId}/${id}`,
    useWorktree: true,
    archivedAt: null,
    ...over,
  }) as Task;

describe('rotationTasksOf (what Ctrl+Tab walks)', () => {
  const tasks = {
    p1: [task('a'), task('b'), task('c', 'p1', { archivedAt: '1' })],
    p2: [task('d', 'p2')],
  };

  it('holds live, unarchived, unexcluded tasks across projects', () => {
    const out = rotationTasksOf(tasks, ['a', 'c', 'd'], new Set(['d']), []);
    expect(out.map((t) => t.id)).toEqual(['a']);
  });

  it('leaves out a task with no live session', () => {
    expect(rotationTasksOf(tasks, ['b'], new Set(), []).map((t) => t.id)).toEqual(['b']);
  });

  it('follows the persisted order, unknown tasks last in list order', () => {
    const out = rotationTasksOf(tasks, ['a', 'b', 'd'], new Set(), ['d', 'a']);
    expect(out.map((t) => t.id)).toEqual(['d', 'a', 'b']);
  });
});

describe('cycledTaskId (next / previous task)', () => {
  const list = [task('a'), task('b'), task('c')];

  it('steps forward and back, wrapping', () => {
    expect(cycledTaskId(list, 'a', 1)).toBe('b');
    expect(cycledTaskId(list, 'c', 1)).toBe('a');
    expect(cycledTaskId(list, 'a', -1)).toBe('c');
  });

  it('with no active task in the list, forward lands on the first and back on the last but one', () => {
    expect(cycledTaskId(list, null, 1)).toBe('a');
    // Today: index -1 stepping back lands on n-2, not the last task.
    expect(cycledTaskId(list, null, -1)).toBe('b');
  });

  it('has nothing to cycle in an empty list', () => {
    expect(cycledTaskId([], 'a', 1)).toBeUndefined();
  });
});
