import { describe, expect, it } from 'vitest';
import { groupTasks, inGroupOrder, mainTaskOf, tasksUnder, underRefusal } from '../mainTask';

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

describe('underRefusal', () => {
  const named = (...of: Parameters<typeof task>) => ({ ...task(...of), name: of[0] });
  const tasks = [
    named('main'),
    named('sub', 'main'),
    named('solo'),
    named('gone', null, '2026-01-01'),
  ];
  const [main, sub, solo] = tasks;

  it('lets a task go under a top-level one, a new one and one that is under another too', () => {
    expect(underRefusal(tasks, 'main', null)).toBeNull();
    expect(underRefusal(tasks, 'main', solo!)).toBeNull();
    expect(underRefusal(tasks, 'solo', sub!)).toBeNull();
  });

  it.each([
    ['an archived task', 'gone', solo, /must be an open task of the same project/],
    ["a task of another project's or none", 'elsewhere', solo, /must be an open task/],
    ['itself', 'solo', solo, /under itself/],
    ['a task that is under one', 'sub', solo, /"sub" is itself under "main"/],
    ['any, with tasks under it', 'solo', main, /"main" has tasks under it/],
  ] as const)('refuses to put a task under %s', (_what, mainId, moved, why) => {
    expect(underRefusal(tasks, mainId, moved!)).toMatch(why);
  });
});
