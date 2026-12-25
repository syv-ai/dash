import { describe, expect, it } from 'vitest';
import { groupTasks, inGroupOrder, mainTaskOf, tasksUnder } from '../mainTask';

const task = (
  id: string,
  parentTaskId: string | null = null,
  archivedAt: string | null = null,
) => ({
  id,
  parentTaskId,
  archivedAt,
});
const shape = (tasks: ReturnType<typeof task>[]) =>
  groupTasks(tasks).map(({ task: t, under }) => [t.id, ...under.map((u) => u.id)]);

describe('groupTasks', () => {
  it('puts each task under its main task, both in the order given', () => {
    expect(
      shape([task('b1', 'b'), task('a'), task('a2', 'a'), task('b'), task('a1', 'a')]),
    ).toEqual([
      ['a', 'a2', 'a1'],
      ['b', 'b1'],
    ]);
  });

  it.each([
    ['archived', [task('main', null, '2026-01-01'), task('t', 'main')]],
    ['deleted', [task('t', 'main')]],
    ["another project's, so not in this list", [task('t', 'elsewhere')]],
    ['the task itself', [task('t', 't')]],
  ])('keeps a task at the top level when what it is under is %s', (_why, tasks) => {
    expect(shape(tasks)).toEqual([['t']]);
  });

  it('never nests deeper than one level, nor loses a task of a longer chain or a loop', () => {
    expect(shape([task('a'), task('b', 'a'), task('c', 'b'), task('d', 'c')])).toEqual([
      ['a', 'b'],
      ['c'],
      ['d'],
    ]);
    expect(shape([task('x', 'y'), task('y', 'x')])).toEqual([['x'], ['y']]);
  });

  it('leaves archived tasks out, also under an open main task', () => {
    expect(shape([task('a'), task('gone', 'a', '2026-01-01')])).toEqual([['a']]);
  });
});

it('reads the order, the main task and the tasks under one from the same grouping', () => {
  const tasks = [task('t', 'm'), task('solo'), task('m')];
  expect(inGroupOrder(tasks).map((t) => t.id)).toEqual(['solo', 'm', 't']);
  expect(mainTaskOf(tasks, 't')?.id).toBe('m');
  expect(mainTaskOf(tasks, 'm')).toBeUndefined();
  expect(tasksUnder(tasks, 'm').map((t) => t.id)).toEqual(['t']);
  expect(tasksUnder(tasks, 'solo')).toEqual([]);
});
