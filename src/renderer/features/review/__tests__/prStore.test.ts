import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type {
  PrDetails,
  PrReview,
  Project,
  PullRequestInfo,
  RelevantPr,
  Task,
} from '@shared/types';

// The projects store pulls in renderer-only modules; stub them as gitStore.test does.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeByPrefix: vi.fn(), restartAllForTask: vi.fn() },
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
  it("looks a task's PRs up at its checkout, split into the current ones and all", async () => {
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr(7), pr(3, { current: false })])));
    const { branchPrs } = await fresh([proj('p1', { baseRef: 'develop' })], [task('t1', 'p1')]);
    expect(await branchPrs.refresh('t1')).toEqual({
      current: [pr(7)],
      all: [pr(7), pr(3, { current: false })],
    });
    expect(api.prForCheckout).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt/t1',
      defaultBranch: 'develop',
    });
  });

  // #132: the old sidebar poll asked the path it closed over.
  it('reads the task as the fetch starts, not as it was when first asked', async () => {
    const { branchPrs, useProjects } = await fresh([proj('p1')], [task('t1', 'p1')]);
    await branchPrs.refresh('t1');
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1', { path: '/moved' })] } });
    await branchPrs.refresh('t1');
    expect(asked(api.prForCheckout).map((a) => a.cwd)).toEqual(['/wt/t1', '/moved']);
  });

  it('asks nothing for a plain folder or a task that is gone: no PRs', async () => {
    const { branchPrs } = await fresh([proj('p1', { isGitRepo: false })], [task('t1', 'p1')]);
    expect(await branchPrs.refresh('t1')).toEqual({ current: [], all: [] });
    expect(await branchPrs.refresh('gone')).toEqual({ current: [], all: [] });
    expect(api.prForCheckout).not.toHaveBeenCalled();
  });

  // G2
  it('an older lookup for a task does not overwrite a newer one; a failed one keeps the last', async () => {
    const older = deferred<unknown>();
    api.prForCheckout = vi
      .fn()
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValueOnce(ok([pr(7, { state: 'merged' })]))
      .mockResolvedValue({ success: false, error: 'offline' });
    const { branchPrs } = await fresh([proj('p1')], [task('t1', 'p1')]);
    const first = branchPrs.refresh('t1');
    await branchPrs.refresh('t1');
    older.resolve(ok([pr(7)]));
    await first.catch(() => undefined);
    expect(branchPrs.get('t1').data?.current).toEqual([pr(7, { state: 'merged' })]);
    await branchPrs.refresh('t1').catch(() => undefined);
    expect(branchPrs.get('t1')).toMatchObject({ status: 'error', stale: true });
    expect(branchPrs.get('t1').data?.current).toEqual([pr(7, { state: 'merged' })]);
  });
});

describe('prReviews', () => {
  // R2
  it("is keyed by project and checkout: another project's same-numbered PR is not there", async () => {
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(12, { title: 'X#12' }))));
    const { prReviews, reloadPrReview } = await fresh();
    await reloadPrReview({ projectId: 'pX', cwd: '/wt/tX', number: 12 });
    expect(prReviews.get({ projectId: 'pX', cwd: '/wt/tX', number: 12 }).data?.title).toBe('X#12');
    expect(prReviews.get({ projectId: 'pY', cwd: '/wt/tY', number: 12 }).data).toBeUndefined();
  });

  it('a reload under way is shared; a forced one supersedes it and answers for both', async () => {
    const older = deferred<unknown>();
    api.prReviewLoad = vi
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
    expect(api.prReviewLoad).toHaveBeenCalledTimes(2);
  });

  it('ensure fetches once; a failure is a value that names why, and the review stays', async () => {
    api.prReviewLoad = vi
      .fn()
      .mockResolvedValueOnce(ok(review(4)))
      .mockResolvedValue({ success: false, error: 'offline' });
    const { ensurePrReview, reloadPrReview, prReviews } = await fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    await ensurePrReview(target);
    await ensurePrReview(target);
    expect(api.prReviewLoad).toHaveBeenCalledTimes(1);
    expect(await reloadPrReview(target)).toEqual({ ok: false, error: 'offline' });
    expect(prReviews.get(target).data).toEqual(review(4));
  });

  it('an edit in place supersedes a fetch that began before it', async () => {
    const poll = deferred<unknown>();
    api.prReviewLoad = vi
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
});

describe('taskRelevant and the review mode', () => {
  const relevant = (n: number) => ({ branch: 'feature', from: [listed(n)], into: [] });
  const mode = { provider: 'github' as const, number: 4 };

  it("a listing carries main's mode for the task", async () => {
    api.prReviewRelevant = vi.fn(() => Promise.resolve(ok({ relevant: relevant(4), mode })));
    const { taskRelevant, modeOf } = await fresh();
    expect(modeOf('t1')).toBeUndefined();
    expect(await taskRelevant.refresh('t1')).toEqual(relevant(4));
    expect(modeOf('t1')).toEqual(mode);
  });

  it('a mode set after the listing was asked wins over the mode it carries; its PRs still land', async () => {
    const before = deferred<unknown>();
    api.prReviewRelevant = vi.fn(() => before.promise);
    const { taskRelevant, useReviewModes, modeOf } = await fresh();
    const loading = taskRelevant.refresh('t1');
    useReviewModes.getState().setMode('t1', mode);
    expect(api.prReviewSetMode).toHaveBeenCalledWith({ taskId: 't1', pr: mode });
    before.resolve(ok({ relevant: relevant(5), mode: null }));
    await loading;
    expect(taskRelevant.get('t1').data).toEqual(relevant(5));
    expect(modeOf('t1')).toEqual(mode);
  });

  it("one task's mode change does not drop another task's answer", async () => {
    const before = deferred<unknown>();
    api.prReviewRelevant = vi.fn(() => before.promise);
    const { taskRelevant, useReviewModes, modeOf } = await fresh();
    const loading = taskRelevant.refresh('t1');
    useReviewModes.getState().setMode('t2', mode);
    before.resolve(ok({ relevant: null, mode }));
    await loading;
    expect(modeOf('t1')).toEqual(mode);
  });

  // R4
  it('an older listing does not overwrite a newer one', async () => {
    const older = deferred<unknown>();
    api.prReviewRelevant = vi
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
    api.prListProject = vi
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
    api.prDetails = vi.fn(({ projectId }: { projectId: string }) =>
      Promise.resolve(ok(details(projectId))),
    ) as unknown as typeof api.prDetails;
    api.prListProject = vi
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
    expect(api.prDetails).toHaveBeenCalledTimes(2);
    // It moved: the details shown are fetched again, the other project's are not.
    await projectPrList.refresh('p1');
    expect(asked(api.prDetails).map((a) => a.projectId)).toEqual(['p1', 'p2', 'p1']);
    stop();
  });
});
