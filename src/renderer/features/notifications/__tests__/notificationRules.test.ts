import { describe, expect, it } from 'vitest';
import type { Project, Task } from '@shared/types';
import { billionMilestones } from '../billionToast';
import { sharedFolderOffenders, sharedFolderSummary } from '../sharedFolderRules';
import { taskNamesOf } from '../thresholds';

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
