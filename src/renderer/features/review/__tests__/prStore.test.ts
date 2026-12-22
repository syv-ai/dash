import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrDetails, PrReview, PullRequestInfo, RelevantPr } from '@shared/pr';
import type { Project, Task } from '@shared/types';
// Transforms the graph at collection, which no test's timeout bounds.
import '../prStore';

// The projects store pulls in renderer-only modules; stub them as gitStore.test does.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const proj = (id: string, over: Partial<Project> = {}): Project =>
  ({ id, name: id, path: `/p/${id}`, isGitRepo: true, gitBranch: 'main', ...over }) as Project;
const task = (id: string, projectId: string, over: Partial<Task> = {}): Task =>
  ({ id, projectId, name: id, branch: 'feature', path: `/wt/${id}`, ...over }) as Task;
const pr = (number: number, over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  number,
  title: `PR ${number}`,
  url: `u${number}`,
  state: 'open',
  provider: 'github',
  current: true,
  ...over,
});
const review = (number: number, over: Partial<PrReview> = {}): PrReview =>
  ({
    provider: 'github',
    number,
    title: 't',
    head: 'h',
    state: 'open',
    threads: [],
    ...over,
  }) as PrReview;
const listed = (number: number, updatedAt: string | null = 'T1'): RelevantPr =>
  ({ number, title: `PR ${number}`, updatedAt }) as RelevantPr;
const details = (title: string) => ({ title }) as unknown as PrDetails;
/** The first argument of each call to a bridge method. */
const asked = (method: unknown) =>
  vi.mocked(method as (a: Record<string, string>) => unknown).mock.calls.map(([a]) => a);
const ok = (data: unknown) => ({ success: true, data });
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function fresh(projects: Project[] = [], tasks: Task[] = []) {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  const tasksByProject: Record<string, Task[]> = {};
  for (const t of tasks) (tasksByProject[t.projectId] ??= []).push(t);
  useProjects.setState({ projects, tasksByProject });
  return {
    useProjects,
    ...(await import('../prStore')),
    ...(await import('../reviewMode')),
  };
}

let api: ReturnType<typeof makeElectronApiMock>;
beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => resetWindow());

describe('branchPrs', () => {
  it("looks a task's PRs up at its checkout: the current ones, all, and the linked ones", async () => {
    const linked = [pr(12, { current: undefined }), pr(5, { current: undefined })];
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve(ok({ prs: [pr(7), pr(3, { current: false })], linked })),
    );
    const { branchPrs } = await fresh([proj('p1')], [task('t1', 'p1')]);
    expect(await branchPrs.refresh('t1')).toEqual({
      current: [pr(7)],
      all: [pr(7), pr(3, { current: false })],
      linked,
    });
    expect(api['pr:forCheckout']).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt/t1',
      taskId: 't1',
    });
  });

  it("keeps the linked PRs last found when main couldn't read them this time", async () => {
    api['pr:forCheckout'] = vi
      .fn()
      .mockResolvedValueOnce(ok({ prs: [pr(7)], linked: [pr(12, { current: undefined })] }))
      .mockResolvedValueOnce(ok({ prs: [pr(8)], linked: null }));
    const { branchPrs } = await fresh([proj('p1')], [task('t1', 'p1')]);
    await branchPrs.refresh('t1');
    expect(await branchPrs.refresh('t1')).toEqual({
      current: [pr(8)],
      all: [pr(8)],
      linked: [pr(12, { current: undefined })],
    });
  });

  // #132: the old sidebar poll asked the path it closed over.
  it('reads the task as the fetch starts, not as it was when first asked', async () => {
    const { branchPrs, useProjects } = await fresh([proj('p1')], [task('t1', 'p1')]);
    await branchPrs.refresh('t1');
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1', { path: '/moved' })] } });
    await branchPrs.refresh('t1');
    expect(asked(api['pr:forCheckout']).map((a) => a.cwd)).toEqual(['/wt/t1', '/moved']);
  });

  it('asks nothing for a plain folder or a task that is gone: no PRs', async () => {
    const { branchPrs } = await fresh([proj('p1', { isGitRepo: false })], [task('t1', 'p1')]);
    expect(await branchPrs.refresh('t1')).toEqual({ current: [], all: [], linked: [] });
    expect(await branchPrs.refresh('gone')).toEqual({ current: [], all: [], linked: [] });
    expect(api['pr:forCheckout']).not.toHaveBeenCalled();
  });

  it('an older lookup for a task does not overwrite a newer one; a failed one keeps the last', async () => {
    const older = deferred<unknown>();
    api['pr:forCheckout'] = vi
      .fn()
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValueOnce(ok({ prs: [pr(7, { state: 'merged' })], linked: [] }))
      .mockResolvedValue({ success: false, error: 'offline' });
    const { branchPrs } = await fresh([proj('p1')], [task('t1', 'p1')]);
    const first = branchPrs.refresh('t1');
    await branchPrs.refresh('t1');
    older.resolve(ok({ prs: [pr(7)], linked: [] }));
    await first.catch(() => undefined);
    expect(branchPrs.get('t1').data?.current).toEqual([pr(7, { state: 'merged' })]);
    await branchPrs.refresh('t1').catch(() => undefined);
    expect(branchPrs.get('t1')).toMatchObject({ status: 'error', stale: true });
    expect(branchPrs.get('t1').data?.current).toEqual([pr(7, { state: 'merged' })]);
  });
});

describe('prCheckouts', () => {
  it('measures a checkout against the PR head, again when its own HEAD moves', async () => {
    const at = { atHead: true, ahead: 0, behind: 0 };
    api['prReview:checkout'] = vi.fn(() => Promise.resolve(ok(at)));
    const { prCheckouts } = await fresh();
    const target = { cwd: '/wt/t1', head: 'h1', headSha: 's1' };
    expect(await prCheckouts.ensure(target)).toEqual({ cwd: '/wt/t1', head: 'h1', at });
    await prCheckouts.ensure(target);
    expect(api['prReview:checkout']).toHaveBeenCalledExactlyOnceWith({ cwd: '/wt/t1', head: 'h1' });
    await prCheckouts.ensure({ ...target, headSha: 's2' });
    expect(api['prReview:checkout']).toHaveBeenCalledTimes(2);
  });

  it('a checkout that cannot be measured reads as not known, under its head', async () => {
    api['prReview:checkout'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'no git' })
      .mockRejectedValueOnce(new Error('gone'));
    const { prCheckouts } = await fresh();
    expect(await prCheckouts.ensure({ cwd: '/wt/t1', head: 'h1', headSha: null })).toEqual({
      cwd: '/wt/t1',
      head: 'h1',
      at: null,
    });
    expect(await prCheckouts.ensure({ cwd: '/wt/t2', head: 'h1', headSha: null })).toEqual({
      cwd: '/wt/t2',
      head: 'h1',
      at: null,
    });
  });
});

describe('prReviews', () => {
  it("is keyed by project and checkout: another project's same-numbered PR is not there", async () => {
    api['prReview:load'] = vi.fn(() => Promise.resolve(ok(review(12, { title: 'X#12' }))));
    const { prReviews, reloadPrReview } = await fresh();
    await reloadPrReview({ projectId: 'pX', cwd: '/wt/tX', number: 12 });
    expect(prReviews.get({ projectId: 'pX', cwd: '/wt/tX', number: 12 }).data?.title).toBe('X#12');
    expect(prReviews.get({ projectId: 'pY', cwd: '/wt/tY', number: 12 }).data).toBeUndefined();
  });

  it('a reload under way is shared; a forced one supersedes it and answers for both', async () => {
    const older = deferred<unknown>();
    api['prReview:load'] = vi
      .fn()
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValue(ok(review(4, { head: 'h2' })));
    const { reloadPrReview } = await fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    const first = reloadPrReview(target);
    expect(reloadPrReview(target)).toBe(first);
    const forced = reloadPrReview(target, { force: true });
    older.resolve(ok(review(4)));
    expect(await first).toEqual({ ok: true, review: review(4, { head: 'h2' }) });
    expect(await forced).toEqual({ ok: true, review: review(4, { head: 'h2' }) });
    expect(api['prReview:load']).toHaveBeenCalledTimes(2);
  });

  it('ensure fetches once; a failure is a value that names why, and the review stays', async () => {
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce(ok(review(4)))
      .mockResolvedValue({ success: false, error: 'offline' });
    const { ensurePrReview, reloadPrReview, prReviews } = await fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    await ensurePrReview(target);
    await ensurePrReview(target);
    expect(api['prReview:load']).toHaveBeenCalledTimes(1);
    expect(await reloadPrReview(target)).toEqual({ ok: false, error: 'offline' });
    expect(prReviews.get(target).data).toEqual(review(4));
  });

  it('an edit in place supersedes a fetch that began before it', async () => {
    const poll = deferred<unknown>();
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce(ok(review(4)))
      .mockImplementationOnce(() => poll.promise);
    const { reloadPrReview, editPrReview, prReviews } = await fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    await reloadPrReview(target);
    const polled = prReviews.refresh(target).catch(() => undefined);
    editPrReview(target, (r) => ({ ...r, title: 'edited' }));
    poll.resolve(ok(review(4)));
    await polled;
    expect(prReviews.get(target).data?.title).toBe('edited');
  });

  it('an edit during a forced reload fetches again, so the reload still answers with the new head', async () => {
    const forced = deferred<unknown>();
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce(ok(review(4)))
      .mockImplementationOnce(() => forced.promise)
      .mockResolvedValue(ok(review(4, { head: 'h2' })));
    const { reloadPrReview, editPrReview, prReviews } = await fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    await reloadPrReview(target);
    const reload = reloadPrReview(target, { force: true });
    editPrReview(target, (r) => ({ ...r, title: 'edited' }));
    forced.resolve(ok(review(4, { head: 'h2' })));
    const result = await reload;
    expect(result.ok && result.review.head).toBe('h2');
    expect(prReviews.get(target).data?.head).toBe('h2');
  });
});

describe('taskRelevant and the review mode', () => {
  const relevant = (n: number) => ({ branch: 'feature', from: [listed(n)], into: [], linked: [] });
  const mode = { provider: 'github' as const, number: 4 };

  it("a listing carries main's mode for the task", async () => {
    api['prReview:relevant'] = vi.fn(() => Promise.resolve(ok({ relevant: relevant(4), mode })));
    const { taskRelevant, modeOf } = await fresh();
    expect(modeOf('t1')).toBeUndefined();
    expect(await taskRelevant.refresh('t1')).toEqual(relevant(4));
    expect(modeOf('t1')).toEqual(mode);
  });

  it('a mode set after the listing was asked wins over the mode it carries; its PRs still land', async () => {
    const before = deferred<unknown>();
    api['prReview:relevant'] = vi.fn(() => before.promise);
    const { taskRelevant, useReviewModes, modeOf } = await fresh();
    const loading = taskRelevant.refresh('t1');
    useReviewModes.getState().setMode('t1', mode);
    expect(api['prReview:setMode']).toHaveBeenCalledWith({ taskId: 't1', pr: mode });
    before.resolve(ok({ relevant: relevant(5), mode: null }));
    await loading;
    expect(taskRelevant.get('t1').data).toEqual(relevant(5));
    expect(modeOf('t1')).toEqual(mode);
  });

  it("one task's mode change does not drop another task's answer", async () => {
    const before = deferred<unknown>();
    api['prReview:relevant'] = vi.fn(() => before.promise);
    const { taskRelevant, useReviewModes, modeOf } = await fresh();
    const loading = taskRelevant.refresh('t1');
    useReviewModes.getState().setMode('t2', mode);
    before.resolve(ok({ relevant: null, mode }));
    await loading;
    expect(modeOf('t1')).toEqual(mode);
  });

  it('a reply with no listing keeps the last one when the ask failed, and drops it with no connection', async () => {
    api['prReview:relevant'] = vi
      .fn()
      .mockResolvedValueOnce(ok({ relevant: relevant(4), unreachable: null, mode: null }))
      .mockResolvedValueOnce(ok({ relevant: null, unreachable: 'failed', mode: null }))
      .mockResolvedValueOnce(ok({ relevant: null, unreachable: 'reconnect', mode: null }));
    const { taskRelevant } = await fresh();
    await taskRelevant.refresh('t1');
    expect(await taskRelevant.refresh('t1')).toEqual(relevant(4));
    expect(await taskRelevant.refresh('t1')).toBeNull();
  });

  it("keeps the linked PRs last listed when main couldn't read them this time", async () => {
    const withLinked = { ...relevant(4), linked: [listed(12)] };
    api['prReview:relevant'] = vi
      .fn()
      .mockResolvedValueOnce(ok({ relevant: withLinked, unreachable: null, mode: null }))
      .mockResolvedValueOnce(
        ok({ relevant: { ...relevant(5), linked: null }, unreachable: null, mode: null }),
      );
    const { taskRelevant } = await fresh();
    await taskRelevant.refresh('t1');
    expect(await taskRelevant.refresh('t1')).toEqual({ ...relevant(5), linked: [listed(12)] });
  });

  it('an older listing does not overwrite a newer one', async () => {
    const older = deferred<unknown>();
    api['prReview:relevant'] = vi
      .fn()
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValue(ok({ relevant: relevant(5), mode: null }));
    const { taskRelevant, modeOf } = await fresh();
    const first = taskRelevant.refresh('t1').catch(() => undefined);
    await taskRelevant.refresh('t1');
    older.resolve(ok({ relevant: relevant(4), mode }));
    await first;
    expect(taskRelevant.get('t1').data).toEqual(relevant(5));
    expect(modeOf('t1')).toBeNull();
  });
});

describe('projectPrList and prDetails', () => {
  it('a failed listing keeps the PRs and carries the error; no provider lists null', async () => {
    api['pr:listProject'] = vi
      .fn()
      .mockResolvedValueOnce(ok([listed(4)]))
      .mockResolvedValueOnce({ success: false, error: 'offline' })
      .mockResolvedValueOnce(ok(null));
    const { projectPrList } = await fresh();
    await projectPrList.refresh('p1');
    await projectPrList.refresh('p1').catch(() => undefined);
    expect(projectPrList.get('p1')).toMatchObject({ data: [listed(4)], status: 'error' });
    expect(await projectPrList.refresh('p1')).toBeNull();
  });

  it("details are per project, and fetched again once a listing moves the PR's updatedAt", async () => {
    api['pr:details'] = vi.fn(({ projectId }: { projectId: string }) =>
      Promise.resolve(ok(details(projectId))),
    ) as unknown as (typeof api)['pr:details'];
    api['pr:listProject'] = vi
      .fn()
      .mockResolvedValueOnce(ok([listed(4, 'T1')]))
      .mockResolvedValueOnce(ok([listed(4, 'T1')]))
      .mockResolvedValue(ok([listed(4, 'T2')]));
    const { projectPrList, prDetails } = await fresh();
    await projectPrList.refresh('p1');
    const stop = prDetails.subscribe({ projectId: 'p1', number: 4 }, () => {});
    await prDetails.ensure({ projectId: 'p1', number: 4 });
    await prDetails.ensure({ projectId: 'p2', number: 4 });
    expect(prDetails.get({ projectId: 'p1', number: 4 }).data).toEqual(details('p1'));
    expect(prDetails.get({ projectId: 'p2', number: 4 }).data).toEqual(details('p2'));
    // The same updatedAt: nothing is asked again.
    await projectPrList.refresh('p1');
    expect(api['pr:details']).toHaveBeenCalledTimes(2);
    // It moved: the details shown are fetched again, the other project's are not.
    await projectPrList.refresh('p1');
    expect(asked(api['pr:details']).map((a) => a.projectId)).toEqual(['p1', 'p2', 'p1']);
    stop();
  });

  it('a listing is asked again each time a view starts showing it, the last one staying meanwhile', async () => {
    api['pr:listProject'] = vi.fn(() => Promise.resolve(ok([listed(4)])));
    const { projectPrList } = await fresh();
    const leave = projectPrList.subscribe('p1', () => {});
    await projectPrList.ensure('p1');
    leave();
    const again = projectPrList.subscribe('p1', () => {});
    expect(projectPrList.get('p1').data).toEqual([listed(4)]);
    expect(api['pr:listProject']).toHaveBeenCalledTimes(2);
    again();
  });

  it("a task's relevant listing moves its PRs' details too, in the task's project", async () => {
    api['pr:details'] = vi.fn(() => Promise.resolve(ok(details('d'))));
    api['prReview:relevant'] = vi
      .fn()
      .mockResolvedValueOnce(
        ok({ relevant: { branch: 'f', from: [listed(4, 'T1')], into: [], linked: [] } }),
      )
      .mockResolvedValue(
        ok({ relevant: { branch: 'f', from: [], into: [], linked: [listed(4, 'T2')] } }),
      );
    const { taskRelevant, prDetails } = await fresh([proj('p1')], [task('t1', 'p1')]);
    await taskRelevant.refresh('t1');
    const stop = prDetails.subscribe({ projectId: 'p1', number: 4 }, () => {});
    await prDetails.ensure({ projectId: 'p1', number: 4 });
    await taskRelevant.refresh('t1');
    expect(api['pr:details']).toHaveBeenCalledTimes(2);
    stop();
  });

  it('a forge that gives no updatedAt: every listing counts as a move, but not against a first fetch under way', async () => {
    const first = deferred<unknown>();
    api['pr:details'] = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(ok(details('b')));
    api['pr:listProject'] = vi.fn(() => Promise.resolve(ok([listed(4, null)])));
    const { projectPrList, prDetails } = await fresh();
    await projectPrList.refresh('p1');
    const stop = prDetails.subscribe({ projectId: 'p1', number: 4 }, () => {});
    await projectPrList.refresh('p1');
    expect(api['pr:details']).toHaveBeenCalledTimes(1);
    first.resolve(ok(details('a')));
    await prDetails.ensure({ projectId: 'p1', number: 4 });
    await projectPrList.refresh('p1');
    expect(api['pr:details']).toHaveBeenCalledTimes(2);
    stop();
  });

  it('details not shown are only marked: fetched when next asked for', async () => {
    api['pr:details'] = vi.fn(() => Promise.resolve(ok(details('d'))));
    api['pr:listProject'] = vi
      .fn()
      .mockResolvedValueOnce(ok([listed(4, 'T1')]))
      .mockResolvedValue(ok([listed(4, 'T2')]));
    const { projectPrList, prDetails } = await fresh();
    await projectPrList.refresh('p1');
    await prDetails.ensure({ projectId: 'p1', number: 4 });
    await projectPrList.refresh('p1');
    expect(api['pr:details']).toHaveBeenCalledTimes(1);
    expect(prDetails.get({ projectId: 'p1', number: 4 }).stale).toBe(true);
    await prDetails.ensure({ projectId: 'p1', number: 4 });
    expect(api['pr:details']).toHaveBeenCalledTimes(2);
  });
});

describe('what the cache tells and keeps', () => {
  it("onBranchPrs hears a task's PRs when a lookup finds them changed, with those before; never an unchanged poll", async () => {
    api['pr:forCheckout'] = vi
      .fn()
      .mockResolvedValueOnce(ok({ prs: [pr(7)], linked: [] }))
      .mockResolvedValueOnce(ok({ prs: [pr(7)], linked: [] }))
      .mockResolvedValue(ok({ prs: [pr(7, { state: 'merged' })], linked: [] }));
    const { branchPrs, onBranchPrs } = await fresh([proj('p1')], [task('t1', 'p1')]);
    const heard: unknown[] = [];
    const stop = onBranchPrs((taskId, prs, before) =>
      heard.push([taskId, prs.current[0]?.state, before?.current[0]?.state]),
    );
    await branchPrs.refresh('t1');
    await branchPrs.refresh('t1');
    await branchPrs.refresh('t1');
    expect(heard).toEqual([
      ['t1', 'open', undefined],
      ['t1', 'merged', 'open'],
    ]);
    stop();
    // Listening held nothing: no lookup was started by it.
    expect(api['pr:forCheckout']).toHaveBeenCalledTimes(3);
  });

  it("a lookup has git read the checkout's live branch too", async () => {
    api['git:currentBranch'] = vi.fn(() => Promise.resolve(ok('switched')));
    const { branchPrs } = await fresh([proj('p1')], [task('t1', 'p1')]);
    const { useGit } = await import('@renderer/features/git');
    await branchPrs.refresh('t1');
    await Promise.resolve();
    expect(api['git:currentBranch']).toHaveBeenCalledWith('/wt/t1');
    expect(useGit.getState().branchByTask.t1).toBe('switched');
  });

  it("the active task's lookup leaves the branch to its git status, which reads it already", async () => {
    const { branchPrs, useProjects } = await fresh([proj('p1')], [task('t1', 'p1')]);
    useProjects.setState({ activeProjectId: 'p1', activeTaskId: 't1' });
    await branchPrs.refresh('t1');
    await Promise.resolve();
    expect(api['pr:forCheckout']).toHaveBeenCalledOnce();
    expect(api['git:currentBranch']).not.toHaveBeenCalled();
  });

  it('a row shown again within the fresh window asks nothing; after it, it asks again', async () => {
    vi.useFakeTimers();
    try {
      const { branchPrs, BRANCH_PRS_FRESH_MS } = await fresh([proj('p1')], [task('t1', 'p1')]);
      const show = async () => {
        const leave = branchPrs.subscribe('t1', () => {});
        await vi.advanceTimersByTimeAsync(0);
        leave();
      };
      await show();
      await show();
      expect(api['pr:forCheckout']).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(BRANCH_PRS_FRESH_MS);
      await show();
      expect(api['pr:forCheckout']).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a task that left the project list keeps its PRs out of the way of a task with the same folder', async () => {
    api['pr:forCheckout'] = vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve(ok({ prs: cwd === '/wt/t1' ? [pr(1)] : [pr(2)], linked: [] })),
    ) as unknown as (typeof api)['pr:forCheckout'];
    const { branchPrs } = await fresh([proj('p1')], [task('t1', 'p1'), task('t2', 'p1')]);
    await Promise.all([branchPrs.refresh('t1'), branchPrs.refresh('t2')]);
    expect(branchPrs.get('t1').data?.current).toEqual([pr(1)]);
    expect(branchPrs.get('t2').data?.current).toEqual([pr(2)]);
  });

  it('an edit to a review that is not loaded does nothing, and edits stay in their project', async () => {
    api['prReview:load'] = vi.fn(() => Promise.resolve(ok(review(4))));
    const { editPrReview, reloadPrReview, prReviews } = await fresh();
    const x = { projectId: 'pX', cwd: '/wt', number: 4 };
    const y = { projectId: 'pY', cwd: '/wt', number: 4 };
    editPrReview(y, (r) => ({ ...r, title: 'never' }));
    expect(prReviews.get(y).data).toBeUndefined();
    await reloadPrReview(x);
    await reloadPrReview(y);
    editPrReview(x, (r) => ({ ...r, title: 'edited' }));
    expect(prReviews.get(x).data?.title).toBe('edited');
    expect(prReviews.get(y).data?.title).toBe('t');
  });

  it('ensure tries again after a failed fetch', async () => {
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'offline' })
      .mockResolvedValue(ok(review(4)));
    const { ensurePrReview } = await fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    expect(await ensurePrReview(target)).toEqual({ ok: false, error: 'offline' });
    expect(await ensurePrReview(target)).toEqual({ ok: true, review: review(4) });
  });
});
