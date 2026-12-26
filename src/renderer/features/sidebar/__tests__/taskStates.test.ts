import { describe, it, expect } from 'vitest';
import type { ActivityInfo } from '@shared/activity';
import type { Project, Task } from '@shared/types';
import { byLastActive, liveRows, listTaskRows, newTaskProjectId, taskGroups } from '../taskStates';

const project = (id: string) => ({ id, name: `Project ${id}` }) as Project;
const task = (id: string, updatedAt: string, extra: Partial<Task> = {}) =>
  ({ id, name: id, projectId: 'p', updatedAt, archivedAt: null, ...extra }) as Task;

const ids = (rows: { task: Task }[]) => rows.map((r) => r.task.id);

/** The tasks of one project `p`, in the order given. */
const inP = (tasks: Task[]) => ({ p: tasks });

describe('listTaskRows', () => {
  const activity: Record<string, ActivityInfo> = {
    busy: { state: 'busy' },
    wait: { state: 'waiting', detail: 'Approve Bash' },
    err: { state: 'error', error: { type: 'billing_error' } },
    done: { state: 'idle' },
    seen: { state: 'idle' },
    asleep: { state: 'stopped' },
  };
  const tasks = [
    task('seen', '2026-01-06'),
    task('busy', '2026-01-01'),
    task('done', '2026-01-02'),
    task('err', '2026-01-03'),
    task('none', '2026-01-07'),
    task('wait', '2026-01-04'),
    task('asleep', '2026-01-05'),
  ];

  it("keeps each task's place whatever its state or last update", () => {
    const order = ['seen', 'busy', 'done', 'err', 'none', 'wait', 'asleep'];
    expect(ids(listTaskRows(inP(tasks), activity, new Set(['done']), [project('p')]))).toEqual(
      order,
    );
    expect(ids(listTaskRows(inP(tasks), {}, new Set(), [project('p')]))).toEqual(order);
  });

  it('lists the projects in their order, then the tasks of one not listed', () => {
    const rows = listTaskRows(
      {
        gone: [task('3', '9', { projectId: 'gone' })],
        b: [task('2', '8', { projectId: 'b' })],
        a: [task('1', '0', { projectId: 'a' }), task('0', '5', { projectId: 'a' })],
      },
      {},
      new Set(),
      [project('a'), project('b')],
    );
    expect(ids(rows)).toEqual(['1', '0', '2', '3']);
    expect(rows.map((r) => r.projectName)).toEqual([
      'Project a',
      'Project a',
      'Project b',
      undefined,
    ]);
  });

  it('gives needs-you and failed rows a reason, and no one else', () => {
    const rows = listTaskRows(inP(tasks), activity, new Set(['done']), []);
    expect(
      Object.fromEntries(rows.filter((r) => r.reason).map((r) => [r.task.id, r.reason])),
    ).toEqual({
      wait: 'Approve Bash',
      err: 'Billing error',
    });
  });

  it('says the task needs you when no detail came with it', () => {
    const rows = listTaskRows(inP([task('w', 'x')]), { w: { state: 'waiting' } }, new Set(), []);
    expect(rows[0]!.reason).toBe('Needs you');
  });

  it('follows a main task with the tasks under it, each naming it', () => {
    const rows = listTaskRows(
      inP([
        task('sub', '1', { parentTaskId: 'main' }),
        task('solo', '2'),
        task('main', '3'),
        task('orphan', '4', { parentTaskId: 'gone' }),
      ]),
      {},
      new Set(),
      [project('p')],
    );
    expect(rows.map((r) => [r.task.id, r.mainTaskName])).toEqual([
      ['solo', undefined],
      ['main', undefined],
      ['sub', 'main'],
      ['orphan', undefined],
    ]);
  });

  it('leaves archived tasks out', () => {
    const rows = listTaskRows(
      inP([task('gone', '2026-01-01', { archivedAt: '2026-01-02' }), task('here', '2026-01-01')]),
      {},
      new Set(),
      [],
    );
    expect(ids(rows)).toEqual(['here']);
  });
});

describe('liveRows', () => {
  it('keeps every task with a live session, the one at rest included, in list order', () => {
    const rows = listTaskRows(
      inP([task('seen', '3'), task('busy', '1'), task('asleep', '4'), task('none', '5')]),
      { busy: { state: 'busy' }, seen: { state: 'idle' }, asleep: { state: 'stopped' } },
      new Set(),
      [],
    );
    expect(ids(liveRows(rows))).toEqual(['seen', 'busy']);
  });
});

describe('taskGroups', () => {
  const list = listTaskRows(
    inP([
      task('busy', '1', { jobId: 'j1' }),
      task('favBusy', '2', { jobId: 'j2', favorite: true }),
      task('seen', '3', { jobId: 'j3' }),
      task('favAsleep', '9', { jobId: 'j4', favorite: true }),
      task('favSeen', '4', { jobId: 'j5', favorite: true }),
      task('asleepOld', '5', { jobId: 'j6' }),
      task('asleepNew', '8', { jobId: 'j7' }),
      task('fresh', '6', { jobId: null, createdAt: '2026-11-26T10:00:00.000Z' }),
      task('waiting', '0', { jobId: 'j8' }),
    ]),
    {
      busy: { state: 'busy' },
      favBusy: { state: 'busy' },
      seen: { state: 'idle' },
      favSeen: { state: 'idle' },
      favAsleep: { state: 'stopped' },
      asleepOld: { state: 'stopped' },
      asleepNew: { state: 'stopped' },
      waiting: { state: 'waiting' },
    },
    new Set(),
    [],
  );
  const launchedAt = '2026-11-26T09:00:00.000Z';
  const groups = taskGroups(list, launchedAt);

  it('puts favourites first in list order, asleep or not (never in Sleeping tasks)', () => {
    expect(ids(groups.favorites)).toEqual(['favBusy', 'favAsleep', 'favSeen']);
  });

  it('keeps the live rest in list order whatever each is doing; a task made this run stays up', () => {
    expect(ids(groups.live)).toEqual(['busy', 'seen', 'fresh', 'waiting']);
  });

  it('lists the sleeping sessions apart, in list order', () => {
    expect(ids(groups.sleeping)).toEqual(['asleepOld', 'asleepNew']);
  });

  // The FNF "main" task on the real data: a main-checkout task made months
  // ago and never started from Dash (no job, no session, no activity).
  it('folds an old task that never ran into Sleeping tasks, with no live session to show', () => {
    const fnfMain = task('fnfMain', '2026-08-26T20:51:50.050Z', {
      name: 'main',
      branch: 'main',
      useWorktree: false,
      jobId: null,
      sessionId: null,
      sessionStoppedAt: null,
      favorite: false,
      createdAt: '2026-08-26T20:51:50.050Z',
    });
    const fnf = taskGroups(listTaskRows(inP([fnfMain]), {}, new Set(), []), launchedAt);
    expect(fnf.live).toEqual([]);
    expect(ids(fnf.sleeping)).toEqual(['fnfMain']);
  });

  it('places every task exactly once', () => {
    const all = [...groups.favorites, ...groups.live, ...groups.sleeping];
    expect(ids(all).sort()).toEqual(ids(list).sort());
  });
});

describe('byLastActive', () => {
  const asleep = (...names: string[]) =>
    listTaskRows(inP(names.map((n) => task(n, '1', { jobId: n }))), {}, new Set(), []);

  it('puts the latest activity first, whatever the list order or last update', () => {
    const rows = asleep('old', 'newest', 'mid');
    expect(ids(byLastActive(rows, { old: 100, newest: 300, mid: 200 }))).toEqual([
      'newest',
      'mid',
      'old',
    ]);
  });

  it('puts tasks with no known activity last, each kept in list order', () => {
    const rows = asleep('never', 'a', 'unread', 'b', 'tieA', 'tieB');
    const lastActive = { never: null, a: 100, b: 200, tieA: 150, tieB: 150 };
    expect(ids(byLastActive(rows, lastActive))).toEqual([
      'b',
      'tieA',
      'tieB',
      'a',
      'never',
      'unread',
    ]);
  });

  it('keeps list order while nothing is known yet', () => {
    expect(ids(byLastActive(asleep('x', 'y', 'z'), {}))).toEqual(['x', 'y', 'z']);
  });
});

describe('newTaskProjectId', () => {
  const projects = [project('a'), project('b')];
  const tasks = [
    task('1', '2026-01-01', { projectId: 'a' }),
    task('2', '2026-01-03', { projectId: 'b' }),
    task('3', '2026-01-09', { projectId: 'gone' }),
    task('4', '2026-01-08', { projectId: 'a', archivedAt: '2026-01-08' }),
  ];

  it('uses the active project', () => {
    expect(newTaskProjectId('a', projects, tasks)).toBe('a');
  });

  it("else the project of the latest live task that's still listed", () => {
    expect(newTaskProjectId(null, projects, tasks)).toBe('b');
    expect(newTaskProjectId('archived-project', projects, tasks)).toBe('b');
  });

  it('else the first project, or none', () => {
    expect(newTaskProjectId(null, projects, [])).toBe('a');
    expect(newTaskProjectId(null, [], tasks)).toBeNull();
  });
});
