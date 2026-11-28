import { describe, expect, it } from 'vitest';
import type { Project, Task } from '@shared/types';
import {
  billionMilestones,
  cycledTaskId,
  legacyShellTabEntries,
  rotationTasksOf,
  sharedFolderOffenders,
  sharedFolderSummary,
  taskNamesOf,
} from '../appTaskRules';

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
const proj = (id: string, name = id): Project => ({ id, name, path: `/p/${id}` }) as Project;

const B = 1_000_000_000;

describe('billionMilestones (the billion-token toast)', () => {
  it('celebrates nothing on the first reading, however large', () => {
    expect(billionMilestones(null, 7 * B)).toEqual([]);
  });

  it('celebrates the billion a live step crosses', () => {
    expect(billionMilestones(B - 10, B + 10)).toEqual([1]);
    expect(billionMilestones(3 * B - 1, 3 * B)).toEqual([3]);
  });

  it('celebrates nothing for a step that stays inside one billion', () => {
    expect(billionMilestones(B + 1, B + 1000)).toEqual([]);
  });

  it('ignores a drop and a standstill', () => {
    expect(billionMilestones(2 * B + 5, 2 * B - 5)).toEqual([]);
    expect(billionMilestones(2 * B, 2 * B)).toEqual([]);
  });

  it('treats a jump of 50M or more as a load or backfill, not a milestone', () => {
    expect(billionMilestones(B - 1, B - 1 + 50_000_000)).toEqual([]);
    expect(billionMilestones(B - 1, B - 1 + 49_999_999)).toEqual([1]);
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

describe('sharedFolderOffenders (the shared-folder warning)', () => {
  const inPlace = (id: string, path: string, branch = 'b', over: Partial<Task> = {}) =>
    task(id, 'p1', { path, branch, useWorktree: false, ...over });

  it('names two in-place tasks on a branch in one folder', () => {
    const out = sharedFolderOffenders(
      { p1: [inPlace('a', '/x'), inPlace('b', '/x'), inPlace('c', '/y')] },
      [proj('p1', 'Proj')],
    );
    expect(out).toEqual([{ projectName: 'Proj', path: '/x', tasks: ['name-a', 'name-b'] }]);
  });

  it('lets tasks with no branch share a folder', () => {
    expect(
      sharedFolderOffenders({ p1: [inPlace('a', '/x', ''), inPlace('b', '/x', '')] }, [proj('p1')]),
    ).toEqual([]);
  });

  it('ignores worktree and archived tasks', () => {
    expect(
      sharedFolderOffenders(
        {
          p1: [
            inPlace('a', '/x'),
            inPlace('b', '/x', 'b', { useWorktree: true }),
            inPlace('c', '/x', 'b', { archivedAt: '1' }),
          ],
        },
        [proj('p1')],
      ),
    ).toEqual([]);
  });

  it("falls back to the project id when the project isn't listed", () => {
    const out = sharedFolderOffenders({ p9: [inPlace('a', '/x'), inPlace('b', '/x')] }, []);
    expect(out[0]!.projectName).toBe('p9');
  });

  it('summarises each project and its tasks, quoted', () => {
    expect(
      sharedFolderSummary([
        { projectName: 'A', path: '/x', tasks: ['one', 'two'] },
        { projectName: 'B', path: '/y', tasks: ['three'] },
      ]),
    ).toBe('"A": "one", "two"; "B": "three"');
  });
});

describe('taskNamesOf', () => {
  it('maps every task id to its name across projects', () => {
    expect(taskNamesOf({ p1: [task('a')], p2: [task('b', 'p2')] })).toEqual({
      a: 'name-a',
      b: 'name-b',
    });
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

describe('legacyShellTabEntries (one-time drawer-tab move to main)', () => {
  const storageOf = (items: Record<string, string>) => {
    const keys = Object.keys(items);
    return {
      length: keys.length,
      key: (i: number) => keys[i] ?? null,
      getItem: (k: string) => items[k] ?? null,
    };
  };

  it('reads each task’s tabs with positions, default labels and the active tab', () => {
    const out = legacyShellTabEntries(
      storageOf({
        'shellTabs:t1': JSON.stringify([{ id: 's1', label: 'dev' }, { id: 's2' }]),
        'shellActiveTab:t1': 's2',
        other: 'x',
      }),
    );
    expect(out).toEqual([
      {
        taskId: 't1',
        tabs: [
          { id: 's1', kind: 'shell', label: 'dev', position: 0 },
          { id: 's2', kind: 'shell', label: '2', position: 1 },
        ],
        activeTabId: 's2',
      },
    ]);
  });

  it('skips corrupt and non-array entries, keeping the rest', () => {
    const out = legacyShellTabEntries(
      storageOf({
        'shellTabs:bad': '{nope',
        'shellTabs:obj': '{"a":1}',
        'shellTabs:ok': '[]',
      }),
    );
    expect(out).toEqual([{ taskId: 'ok', tabs: [], activeTabId: null }]);
  });

  it('finds nothing in clean storage', () => {
    expect(legacyShellTabEntries(storageOf({}))).toEqual([]);
  });
});
