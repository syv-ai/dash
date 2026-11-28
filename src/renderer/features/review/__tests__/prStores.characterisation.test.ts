/*
 * Characterisation of the three PR caches before 9.2 folds them into one
 * `prStore`: gitStore's PR half (`prs`, `prByTask`, `branchPrsByTask`),
 * projectPrsStore (a project's open PRs and their details) and prReviewStore
 * (a PR's review and a task's relevant PRs and review mode). Each test pins
 * today's behaviour through the stores' public actions; the `it.fails` ones
 * races G2, R2 and R4 (docs/plans/2026-11-28-races.md) were `it.fails` until
 * 9.2 put the three behind `prStore`; R2 reads through its project-keyed reader.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type {
  PrDetails,
  PrProvider,
  PrReview,
  Project,
  PullRequestInfo,
  RelevantPr,
  RelevantPrs,
  Task,
} from '@shared/types';

// gitStore reads the active task from the projects store, which pulls in
// renderer-only modules; stub them as gitStore.test does.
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
  ({
    id,
    name: id,
    path: `/p/${id}`,
    isGitRepo: true,
    gitRemote: null,
    gitBranch: 'main',
    ...over,
  }) as Project;
const task = (id: string, projectId: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId,
    name: id,
    branch: 'feature',
    path: `/wt/${id}`,
    useWorktree: true,
    archivedAt: null,
    ...over,
  }) as Task;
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
    checks: [],
    threads: [],
    ...over,
  }) as PrReview;
const listed = (number: number): RelevantPr => ({ number, title: `PR ${number}` }) as RelevantPr;
const relevant = (...from: number[]): RelevantPrs => ({
  branch: 'feature',
  from: from.map(listed),
  into: [],
});
/** gitStore's PR_REDETECT_DEBOUNCE, which its feature index doesn't export (9.3 deletes it). */
const PR_REDETECT_DEBOUNCE = 1_500;
const details = (title: string) => ({ title }) as unknown as PrDetails;

const ok = (data: unknown) => ({ success: true, data });
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function freshStores() {
  vi.resetModules();
  const git = await import('@renderer/features/git');
  const projectPrs = await import('../projectPrsStore');
  const reviews = await import('../prReviewStore');
  return { ...git, ...projectPrs, ...reviews };
}

let api: ReturnType<typeof makeElectronApiMock>;
beforeEach(() => {
  vi.useFakeTimers();
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => {
  vi.useRealTimers();
  resetWindow();
});

describe("gitStore's PR half", () => {
  it('detectPr sets prByTask for the active task', async () => {
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr(7), pr(3, { current: false })])));
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1', { baseRef: 'develop' }), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    expect(api.prForCheckout).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt/t1',
      defaultBranch: 'develop',
    });
    expect(useGit.getState().prs).toEqual([pr(7)]);
    expect(useGit.getState().prByTask.t1).toEqual([pr(7)]);
    expect(useGit.getState().branchPrsByTask.t1).toEqual([pr(7), pr(3, { current: false })]);
  });

  it('on the default branch or a plain folder, writes empty lists and asks nothing', async () => {
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'main');
    useGit.getState().detectPr(proj('p2', { isGitRepo: false }), task('t2', 'p2'), 'feature');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.prForCheckout).not.toHaveBeenCalled();
    expect(useGit.getState().prByTask).toEqual({ t1: [], t2: [] });
    expect(useGit.getState().branchPrsByTask).toEqual({ t1: [], t2: [] });
  });

  it('polls the active task every 30 s until stopPrDetect', async () => {
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    expect(api.prForCheckout).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.prForCheckout).toHaveBeenCalledTimes(2);
    useGit.getState().stopPrDetect();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(api.prForCheckout).toHaveBeenCalledTimes(2);
  });

  it('a branch change re-detects after the debounce', async () => {
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'renamed');
    await vi.advanceTimersByTimeAsync(PR_REDETECT_DEBOUNCE - 1);
    expect(api.prForCheckout).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.prForCheckout).toHaveBeenCalledTimes(2);
  });

  it("a task switch clears `prs` at once and keeps every task's prByTask (nothing is evicted)", async () => {
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr(7)])));
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    api.prForCheckout = vi.fn(() => new Promise(() => {}));
    useGit.getState().detectPr(proj('p1'), task('t2', 'p1'), 'feature');
    expect(useGit.getState().prs).toEqual([]);
    expect(useGit.getState().prByTask.t1).toEqual([pr(7)]);
    useGit.getState().stopPrDetect();
    expect(useGit.getState().prByTask.t1).toEqual([pr(7)]);
  });

  it('an answer for a task no longer detected is dropped', async () => {
    const late = deferred<unknown>();
    api.prForCheckout = vi
      .fn()
      .mockImplementationOnce(() => late.promise)
      .mockResolvedValue(ok([pr(9)]));
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    useGit.getState().detectPr(proj('p1'), task('t2', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    late.resolve(ok([pr(7)]));
    await vi.advanceTimersByTimeAsync(0);
    expect(useGit.getState().prs).toEqual([pr(9)]);
    expect(useGit.getState().prByTask.t1).toBeUndefined();
  });

  it("a poll that finds the same PRs keeps the lists; a PR's new state or checks replace them", async () => {
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr(7, { ci: 'pending' })])));
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    const first = useGit.getState().prByTask.t1;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(useGit.getState().prByTask.t1).toBe(first);
    api.prForCheckout = vi.fn(() =>
      Promise.resolve(ok([pr(7, { state: 'merged', ci: 'passing' })])),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(useGit.getState().prByTask.t1).toEqual([pr(7, { state: 'merged', ci: 'passing' })]);
    expect(useGit.getState().prs).toEqual([pr(7, { state: 'merged', ci: 'passing' })]);
  });

  it("detectProjectPrs fetches every task of the project at once and keeps a failed task's last PRs", async () => {
    api.prForCheckout = vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve(ok(cwd === '/wt/t1' ? [pr(1)] : [pr(2)])),
    ) as unknown as typeof api.prForCheckout;
    const { useGit } = await freshStores();
    const tasks = [task('t1', 'p1'), task('t2', 'p1')];
    await useGit.getState().detectProjectPrs(proj('p1'), tasks);
    expect(useGit.getState().prByTask).toEqual({ t1: [pr(1)], t2: [pr(2)] });
    api.prForCheckout = vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve(cwd === '/wt/t1' ? ok([]) : { success: false, error: 'offline' }),
    ) as unknown as typeof api.prForCheckout;
    await useGit.getState().detectProjectPrs(proj('p1'), tasks);
    expect(useGit.getState().prByTask).toEqual({ t1: [], t2: [pr(2)] });
  });

  it('detectProjectPrs asks nothing for a plain folder', async () => {
    const { useGit } = await freshStores();
    await useGit.getState().detectProjectPrs(proj('p1', { isGitRepo: false }), [task('t1', 'p1')]);
    expect(api.prForCheckout).not.toHaveBeenCalled();
    expect(useGit.getState().prByTask).toEqual({});
  });

  it("the task's own detect and the project sweep each ask for the same task (no sharing)", async () => {
    const { useGit } = await freshStores();
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await useGit.getState().detectProjectPrs(proj('p1'), [task('t1', 'p1')]);
    const asks = { projectId: 'p1', cwd: '/wt/t1', defaultBranch: 'main' };
    expect(vi.mocked(api.prForCheckout).mock.calls).toEqual([[asks], [asks]]);
  });

  // G2: two pollers write one PR slot unordered.
  it('an older PR listing for a task does not overwrite a newer one', async () => {
    const sweep = deferred<unknown>();
    api.prForCheckout = vi
      .fn()
      .mockImplementationOnce(() => sweep.promise)
      .mockResolvedValue(ok([pr(7, { state: 'merged' })]));
    const { useGit } = await freshStores();
    const swept = useGit.getState().detectProjectPrs(proj('p1'), [task('t1', 'p1')]);
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    expect(useGit.getState().prByTask.t1).toEqual([pr(7, { state: 'merged' })]);
    sweep.resolve(ok([pr(7)]));
    await swept;
    expect(useGit.getState().prByTask.t1).toEqual([pr(7, { state: 'merged' })]);
  });
});

describe('projectPrsStore', () => {
  it('loadList shares a listing under way; once it lands, a call lists again (no fresh window)', async () => {
    api.prListProject = vi.fn(() => Promise.resolve(ok([listed(4)])));
    const { useProjectPrs } = await freshStores();
    const { loadList } = useProjectPrs.getState();
    await Promise.all([loadList('p1'), loadList('p1')]);
    expect(api.prListProject).toHaveBeenCalledTimes(1);
    expect(api.prListProject).toHaveBeenCalledWith({ projectId: 'p1' });
    await loadList('p1');
    expect(api.prListProject).toHaveBeenCalledTimes(2);
    await loadList('p2');
    expect(useProjectPrs.getState().lists).toEqual({
      p1: { prs: [listed(4)], error: null },
      p2: { prs: [listed(4)], error: null },
    });
  });

  it('a failed listing keeps the PRs and names the error; a forge with no provider lists null', async () => {
    api.prListProject = vi
      .fn()
      .mockResolvedValueOnce(ok([listed(4)]))
      .mockResolvedValueOnce({ success: false, error: 'offline' })
      .mockResolvedValueOnce(ok(null));
    const { useProjectPrs } = await freshStores();
    const { loadList } = useProjectPrs.getState();
    await loadList('p1');
    await loadList('p1');
    expect(useProjectPrs.getState().lists.p1).toEqual({ prs: [listed(4)], error: 'offline' });
    await loadList('p1');
    expect(useProjectPrs.getState().lists.p1).toEqual({ prs: null, error: null });
  });

  it('loadDetails fills details by key', async () => {
    api.prDetails = vi.fn(({ projectId }: { projectId: string }) =>
      Promise.resolve(ok(details(projectId))),
    ) as unknown as typeof api.prDetails;
    const { useProjectPrs, prDetailsOf, projectPrKey } = await freshStores();
    const { loadDetails } = useProjectPrs.getState();
    await loadDetails('p1', 4, 'T1');
    await loadDetails('p2', 4, 'T1');
    expect(projectPrKey('p1', 4)).toBe('p1:4');
    expect(Object.keys(useProjectPrs.getState().details).sort()).toEqual(['p1:4', 'p2:4']);
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())).toEqual(details('p1'));
    expect(prDetailsOf('p2', 4)(useProjectPrs.getState())).toEqual(details('p2'));
    expect(prDetailsOf('p1', 5)(useProjectPrs.getState())).toBeNull();
  });

  it('loadDetails refetches only when updatedAt moves or is unknown; a failure keeps the last', async () => {
    api.prDetails = vi
      .fn()
      .mockResolvedValueOnce(ok(details('a')))
      .mockResolvedValueOnce({ success: false, error: 'rate limited' })
      .mockResolvedValue(ok(details('b')));
    const { useProjectPrs, prDetailsOf } = await freshStores();
    const { loadDetails } = useProjectPrs.getState();
    await loadDetails('p1', 4, 'T1');
    await loadDetails('p1', 4, 'T1');
    expect(api.prDetails).toHaveBeenCalledTimes(1);
    expect(await loadDetails('p1', 4, 'T2')).toEqual({ ok: false, error: 'rate limited' });
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())).toEqual(details('a'));
    await loadDetails('p1', 4, null);
    await loadDetails('p1', 4, null);
    expect(api.prDetails).toHaveBeenCalledTimes(4);
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())).toEqual(details('b'));
  });
});

describe('prReviewStore', () => {
  it('load(review) is keyed by provider and number', async () => {
    api.prReviewLoad = vi.fn(({ number }: { number: number }) =>
      Promise.resolve(ok(review(number, { provider: number === 4 ? 'ado' : 'github' }))),
    ) as unknown as typeof api.prReviewLoad;
    const { usePrReviews, prKey } = await freshStores();
    await usePrReviews.getState().load('p1', '/wt/t1', 4);
    await usePrReviews.getState().load('p1', '/wt/t1', 5);
    expect(prKey('ado', 4)).toBe('ado:4');
    expect(Object.keys(usePrReviews.getState().byPr).sort()).toEqual(['ado:4', 'github:5']);
  });

  it('a load under way is shared per project, checkout and number, not across checkouts', async () => {
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(4))));
    const { usePrReviews } = await freshStores();
    const { load } = usePrReviews.getState();
    await Promise.all([load('p1', '/wt/a', 4), load('p1', '/wt/a', 4), load('p1', '/wt/b', 4)]);
    expect(vi.mocked(api.prReviewLoad).mock.calls).toEqual([
      [{ projectId: 'p1', cwd: '/wt/a', number: 4 }],
      [{ projectId: 'p1', cwd: '/wt/b', number: 4 }],
    ]);
  });

  it('a reload replaces the review whole: its state, checks and threads', async () => {
    const checks = [{ name: 'ci', state: 'passing' }] as unknown as PrReview['checks'];
    api.prReviewLoad = vi
      .fn()
      .mockResolvedValueOnce(ok(review(4)))
      .mockResolvedValueOnce(ok(review(4, { state: 'merged', checks })))
      .mockResolvedValue({ success: false, error: 'offline' });
    const { usePrReviews, prKey } = await freshStores();
    const { load } = usePrReviews.getState();
    await load('p1', '/wt/t1', 4);
    await load('p1', '/wt/t1', 4);
    const merged = review(4, { state: 'merged', checks });
    expect(usePrReviews.getState().byPr[prKey('github', 4)]).toEqual(merged);
    expect(await load('p1', '/wt/t1', 4)).toEqual({ ok: false, error: 'offline' });
    expect(usePrReviews.getState().byPr[prKey('github', 4)]).toEqual(merged);
  });

  it("loadPrs fills a task's relevant PRs and mode; a failed listing keeps the last", async () => {
    api.prReviewRelevant = vi
      .fn()
      .mockResolvedValueOnce(ok({ relevant: relevant(4), mode: { provider: 'github', number: 4 } }))
      .mockResolvedValueOnce({ success: false, error: 'offline' });
    const { usePrReviews } = await freshStores();
    await usePrReviews.getState().loadPrs('t1');
    expect(api.prReviewRelevant).toHaveBeenCalledWith({ taskId: 't1' });
    const first = { relevant: relevant(4), mode: { provider: 'github', number: 4 } };
    expect(usePrReviews.getState().prs.t1).toEqual(first);
    await usePrReviews.getState().loadPrs('t1');
    expect(usePrReviews.getState().prs.t1).toEqual(first);
  });

  it('setMode shows the mode at once, keeps the listing and saves behind', async () => {
    api.prReviewRelevant = vi.fn(() => Promise.resolve(ok({ relevant: relevant(4), mode: null })));
    const { usePrReviews } = await freshStores();
    await usePrReviews.getState().loadPrs('t1');
    usePrReviews.getState().setMode('t1', { provider: 'github', number: 4 });
    expect(usePrReviews.getState().prs.t1).toEqual({
      relevant: relevant(4),
      mode: { provider: 'github', number: 4 },
    });
    expect(api.prReviewSetMode).toHaveBeenCalledWith({
      taskId: 't1',
      pr: { provider: 'github', number: 4 },
    });
  });

  it('setMode bumps the generation: a load started before it does not apply its mode', async () => {
    const before = deferred<unknown>();
    api.prReviewRelevant = vi.fn(() => before.promise);
    const { usePrReviews } = await freshStores();
    const loading = usePrReviews.getState().loadPrs('t1');
    usePrReviews.getState().setMode('t1', { provider: 'github', number: 4 });
    before.resolve(ok({ relevant: relevant(5), mode: null }));
    await loading;
    expect(usePrReviews.getState().prs.t1).toEqual({
      relevant: relevant(5),
      mode: { provider: 'github', number: 4 },
    });
  });

  it("modeReviewOf reads the review of the task's mode PR; null in normal mode or before it loads", async () => {
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(4))));
    const { usePrReviews, modeReviewOf } = await freshStores();
    expect(modeReviewOf('t1')(usePrReviews.getState())).toBeNull();
    usePrReviews.getState().setMode('t1', { provider: 'github', number: 4 });
    expect(modeReviewOf('t1')(usePrReviews.getState())).toBeNull();
    await usePrReviews.getState().load('p1', '/wt/t1', 4);
    expect(modeReviewOf('t1')(usePrReviews.getState())).toEqual(review(4));
  });

  it("every task's listing and every PR's review stay (nothing is evicted)", async () => {
    api.prReviewRelevant = vi.fn(({ taskId }: { taskId: string }) =>
      Promise.resolve(ok({ relevant: relevant(taskId === 't1' ? 1 : 2), mode: null })),
    ) as unknown as typeof api.prReviewRelevant;
    api.prReviewLoad = vi.fn(({ number }: { number: number }) =>
      Promise.resolve(ok(review(number))),
    ) as unknown as typeof api.prReviewLoad;
    const { usePrReviews } = await freshStores();
    const s = usePrReviews.getState();
    await s.loadPrs('t1');
    await s.load('p1', '/wt/t1', 1);
    await s.loadPrs('t2');
    await s.load('p2', '/wt/t2', 2);
    expect(Object.keys(usePrReviews.getState().prs)).toEqual(['t1', 't2']);
    expect(Object.keys(usePrReviews.getState().byPr)).toEqual(['github:1', 'github:2']);
  });

  // R2: a PR's review is keyed without its project.
  it("two projects' PRs with the same number do not share a review", async () => {
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(12, { title: 'X#12' }))));
    const { usePrReviews } = await freshStores();
    const { prReviews } = await import('../prStore');
    usePrReviews.getState().setMode('tX', { provider: 'github', number: 12 });
    await usePrReviews.getState().load('pX', '/wt/tX', 12);
    expect(prReviews.get({ projectId: 'pX', cwd: '/wt/tX', number: 12 }).data?.title).toBe('X#12');
    // Project Y's task is in review mode for its own #12, not loaded yet:
    // the reader takes the project, so X's review is not there.
    usePrReviews.getState().setMode('tY', { provider: 'github', number: 12 });
    expect(prReviews.get({ projectId: 'pY', cwd: '/wt/tY', number: 12 }).data).toBeUndefined();
  });

  // R4: loadPrs has no latest-wins.
  it('an older relevant listing does not overwrite a newer one', async () => {
    const older = deferred<unknown>();
    api.prReviewRelevant = vi
      .fn()
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValue(ok({ relevant: relevant(5), mode: null }));
    const { usePrReviews } = await freshStores();
    const first = usePrReviews.getState().loadPrs('t1');
    await usePrReviews.getState().loadPrs('t1');
    older.resolve(ok({ relevant: relevant(4), mode: null }));
    await first;
    expect(usePrReviews.getState().prs.t1?.relevant).toEqual(relevant(5));
  });
});

describe('how the three caches meet today', () => {
  it("the project's PR card and the review view fetch the same PR apart, each into its own cache", async () => {
    api.prDetails = vi.fn(() => Promise.resolve(ok(details('card'))));
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(4))));
    const { useProjectPrs, usePrReviews, prDetailsOf, prKey } = await freshStores();
    await Promise.all([
      useProjectPrs.getState().loadDetails('p1', 4, 'T1'),
      usePrReviews.getState().load('p1', '/wt/t1', 4),
    ]);
    expect(api.prDetails).toHaveBeenCalledWith({ projectId: 'p1', number: 4 });
    expect(api.prReviewLoad).toHaveBeenCalledWith({ projectId: 'p1', cwd: '/wt/t1', number: 4 });
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())).toEqual(details('card'));
    expect(usePrReviews.getState().byPr[prKey('github' as PrProvider, 4)]).toEqual(review(4));
  });

  it("a PR's state seen by the task's detect does not reach the review or the project listing", async () => {
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr(4, { state: 'merged' })])));
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(4))));
    api.prListProject = vi.fn(() =>
      Promise.resolve(ok([{ ...listed(4), state: 'open' } as RelevantPr])),
    );
    const { useGit, useProjectPrs, usePrReviews, prKey } = await freshStores();
    await usePrReviews.getState().load('p1', '/wt/t1', 4);
    await useProjectPrs.getState().loadList('p1');
    useGit.getState().detectPr(proj('p1'), task('t1', 'p1'), 'feature');
    await vi.advanceTimersByTimeAsync(0);
    expect(useGit.getState().prByTask.t1?.[0]?.state).toBe('merged');
    expect(usePrReviews.getState().byPr[prKey('github', 4)]?.state).toBe('open');
    expect(useProjectPrs.getState().lists.p1?.prs?.[0]?.state).toBe('open');
  });
});
