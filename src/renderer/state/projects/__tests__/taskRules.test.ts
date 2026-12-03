import { describe, expect, it } from 'vitest';
import type { Task } from '@shared/types';
import {
  allTasksLoaded,
  cycledTaskId,
  prunedRotationOrder,
  rotationTasksOf,
  shouldDeselectActiveTask,
  withoutTask,
} from '../taskRules';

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

describe('withoutTask (selecting a task clears its unseen mark and its rotation exclusion)', () => {
  it('drops the opened task and leaves the others', () => {
    const next = withoutTask(new Set(['a', 'b']), 'a');
    expect([...next]).toEqual(['b']);
  });

  it('returns the same set when the task was not in it, so the store does not change', () => {
    const prev = new Set(['b']);
    expect(withoutTask(prev, 'a')).toBe(prev);
  });

  it('never mutates the set it was given', () => {
    const prev = new Set(['a']);
    withoutTask(prev, 'a');
    expect(prev.has('a')).toBe(true);
  });
});

describe('prunedRotationOrder', () => {
  it('drops ids of tasks that no longer exist', () => {
    expect(prunedRotationOrder({ p1: [task('a'), task('c')] }, ['a', 'b', 'c'])).toEqual([
      'a',
      'c',
    ]);
  });

  it('asks for no change when every id still exists', () => {
    expect(prunedRotationOrder({ p1: [task('a')] }, ['a'])).toBeNull();
  });

  it('keeps an archived task (it still exists)', () => {
    expect(prunedRotationOrder({ p1: [task('a', 'p1', { archivedAt: '1' })] }, ['a'])).toBeNull();
  });

  it('prunes nothing before any task has loaded, so a cold start keeps the order', () => {
    expect(prunedRotationOrder({}, ['a', 'b'])).toBeNull();
    expect(prunedRotationOrder({ p1: [] }, ['a', 'b'])).toBeNull();
  });
});

describe('allTasksLoaded / shouldDeselectActiveTask', () => {
  const find = (byProject: Record<string, Task[]>) => (id: string) =>
    Object.values(byProject)
      .flat()
      .find((t) => t.id === id);

  const listed = [{ id: 'p1' }, { id: 'p2' }];

  it('matches each listed project to its loaded tasks', () => {
    expect(allTasksLoaded(listed, { p1: [] })).toBe(false);
    expect(allTasksLoaded(listed, { p1: [], p2: [] })).toBe(true);
    expect(allTasksLoaded(listed, { p1: [], p2: [], gone: [] })).toBe(true);
  });

  it('does not count a stale entry for a project no longer listed', () => {
    expect(allTasksLoaded(listed, { p1: [], gone: [] })).toBe(false);
  });

  it('keeps a task that vanished while a stale entry stands in for an unloaded project', () => {
    const byProject = { p1: [task('x')], gone: [] };
    expect(shouldDeselectActiveTask('a', listed, byProject, find(byProject))).toBe(false);
  });

  it('keeps a task that vanished until every project has loaded', () => {
    const byProject = { p1: [task('x')] };
    expect(shouldDeselectActiveTask('a', listed, byProject, find(byProject))).toBe(false);
  });

  it('deselects a task that vanished once every project has loaded', () => {
    const byProject = { p1: [task('x')], p2: [] };
    expect(shouldDeselectActiveTask('a', listed, byProject, find(byProject))).toBe(true);
  });

  it('deselects an archived task', () => {
    const byProject = { p1: [task('a', 'p1', { archivedAt: '1' })] };
    expect(shouldDeselectActiveTask('a', [{ id: 'p1' }], byProject, find(byProject))).toBe(true);
  });

  it('keeps a live task, and does nothing with no selection or no projects', () => {
    const byProject = { p1: [task('a')] };
    expect(shouldDeselectActiveTask('a', [{ id: 'p1' }], byProject, find(byProject))).toBe(false);
    expect(shouldDeselectActiveTask(null, [{ id: 'p1' }], byProject, find(byProject))).toBe(false);
    expect(shouldDeselectActiveTask('a', [], {}, find({}))).toBe(false);
  });
});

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

  it('with no active task in the list, forward lands on the first and back on the last', () => {
    expect(cycledTaskId(list, null, 1)).toBe('a');
    expect(cycledTaskId(list, null, -1)).toBe('c');
  });

  it('has nothing to cycle in an empty list', () => {
    expect(cycledTaskId([], 'a', 1)).toBeUndefined();
  });
});
