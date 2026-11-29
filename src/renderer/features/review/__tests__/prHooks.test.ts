/*
 * The PR cache as components read it: each hook over the real `prStore`,
 * main standing behind the IPC mock.
 */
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

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);
// Zustand's own hook reads the real React: stand every store on the harness.
vi.mock('zustand', async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  type Init = import('zustand/vanilla').StateCreator<unknown>;
  const make = (init: Init) => harnessedStore(createStore(init) as never);
  return { create: (init?: Init) => (init ? make(init) : make) };
});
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
const task = (id: string, projectId: string): Task =>
  ({ id, projectId, name: id, branch: 'feature', path: `/wt/${id}` }) as Task;
const pr = (number: number): PullRequestInfo => ({
  number,
  title: `PR ${number}`,
  url: `u${number}`,
  state: 'open',
  provider: 'github',
  current: true,
});
const review = (number: number, over: Partial<PrReview> = {}): PrReview =>
  ({ provider: 'github', number, head: 'h', state: 'open', threads: [], ...over }) as PrReview;
const listed = (number: number, updatedAt = 'T1'): RelevantPr =>
  ({ number, title: `PR ${number}`, updatedAt, headRefName: 'x' }) as RelevantPr;
const details = (title: string) => ({ title }) as unknown as PrDetails;
const ok = (data: unknown) => ({ success: true, data });
const settle = () => new Promise((r) => setTimeout(r, 0));

// One module graph for the file (the harness, the stores and the hooks must
// share it); each test starts from an empty cache.
const { renderHook, unmountAll } = await import('@renderer/platform/__tests__/helpers/hookHarness');
const { useProjects } = await import('@renderer/state/projects');
const hooks = await import('../prHooks');
const store = await import('../prStore');
const { useReviewModes } = await import('../reviewMode');

function fresh(projects: Project[] = [proj('p1')], tasks: Task[] = [task('t1', 'p1')]) {
  const tasksByProject: Record<string, Task[]> = {};
  for (const t of tasks) (tasksByProject[t.projectId] ??= []).push(t);
  useProjects.setState({ projects, tasksByProject });
  return { renderHook, useProjects, useReviewModes, ...hooks, ...store };
}

let api: ReturnType<typeof makeElectronApiMock>;
beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
  for (const resource of [
    store.branchPrs,
    store.taskRelevant,
    store.projectPrList,
    store.prDetails,
    store.prReviews,
  ]) {
    resource.clear();
  }
  useReviewModes.setState({ modes: {} });
});
afterEach(() => {
  unmountAll();
  resetWindow();
});

describe('useProjectPrList', () => {
  it('lists the project’s PRs when shown, again for another project, and again each time it is shown', async () => {
    api.prListProject = vi.fn(() => Promise.resolve(ok([listed(4)])));
    const { renderHook, useProjectPrList } = fresh([proj('p1'), proj('p2')], []);
    const h = renderHook((p: { id: string }) => useProjectPrList(p.id), { id: 'p1' });
    expect(h.result.listing).toBeUndefined();
    expect(h.result.groups).toBeNull();
    await settle();
    expect(api.prListProject).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(h.result.listing).toEqual({ prs: [listed(4)], error: null, unreachable: null });
    expect(h.result.groups).not.toBeNull();
    h.rerender({ id: 'p2' });
    await settle();
    expect(api.prListProject).toHaveBeenLastCalledWith({ projectId: 'p2' });
    h.unmount();
    // Shown again: the last listing shows at once, and it is listed again.
    const again = renderHook(() => useProjectPrList('p1'));
    expect(again.result.listing?.prs).toEqual([listed(4)]);
    await settle();
    expect(api.prListProject).toHaveBeenCalledTimes(3);
  });

  it('asks nothing for a plain folder', async () => {
    const { renderHook, useProjectPrList } = fresh([proj('p1', { isGitRepo: false })], []);
    const h = renderHook(() => useProjectPrList('p1'));
    await settle();
    expect(api.prListProject).not.toHaveBeenCalled();
    expect(h.result.listing).toBeUndefined();
  });

  it('a forge with no provider lists null (no groups); a failed listing keeps the PRs and names the error', async () => {
    api.prListProject = vi
      .fn()
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce(ok([listed(4)]))
      .mockResolvedValue({ success: false, error: 'offline' });
    const { renderHook, useProjectPrList } = fresh();
    const h = renderHook(() => useProjectPrList('p1'));
    await settle();
    expect(h.result.listing).toEqual({ prs: null, error: null, unreachable: null });
    expect(h.result.groups).toBeNull();
    await h.result.reload();
    expect(h.result.listing).toEqual({ prs: [listed(4)], error: null, unreachable: null });
    await h.result.reload();
    expect(h.result.listing).toEqual({ prs: [listed(4)], error: 'offline', unreachable: null });
  });

  it('a first listing that fails shows no PRs and the error', async () => {
    api.prListProject = vi.fn(() => Promise.resolve({ success: false, error: 'offline' }));
    const { renderHook, useProjectPrList } = fresh();
    const h = renderHook(() => useProjectPrList('p1'));
    await settle();
    expect(h.result.listing).toEqual({ prs: [], error: 'offline', unreachable: null });
  });
});

describe('usePrDetails', () => {
  type Shown = { pr: { number: number } | null };

  it('fetches while a PR is given, once; again when a listing moves its updatedAt', async () => {
    api.prDetails = vi
      .fn()
      .mockResolvedValueOnce(ok(details('a')))
      .mockResolvedValue(ok(details('b')));
    api.prListProject = vi
      .fn()
      .mockResolvedValueOnce(ok([listed(3, 'T1')]))
      .mockResolvedValue(ok([listed(3, 'T2')]));
    const { renderHook, usePrDetails, projectPrList } = fresh();
    await projectPrList.refresh('p1');
    const h = renderHook((p: Shown) => usePrDetails('p1', p.pr), { pr: null } as Shown);
    await settle();
    expect(api.prDetails).not.toHaveBeenCalled();
    h.rerender({ pr: { number: 3 } });
    await settle();
    expect(api.prDetails).toHaveBeenCalledWith({ projectId: 'p1', number: 3 });
    expect(h.result.details).toEqual(details('a'));
    h.rerender({ pr: { number: 3 } });
    await settle();
    expect(api.prDetails).toHaveBeenCalledTimes(1);
    await projectPrList.refresh('p1');
    await settle();
    expect(api.prDetails).toHaveBeenCalledTimes(2);
    expect(h.result.details).toEqual(details('b'));
  });

  it('names a failed fetch, keeping the last details, and clears it on success', async () => {
    api.prDetails = vi
      .fn()
      .mockResolvedValueOnce(ok(details('a')))
      .mockResolvedValueOnce({ success: false, error: 'rate limited' })
      .mockResolvedValue(ok(details('b')));
    const { renderHook, usePrDetails, prDetails } = fresh();
    const h = renderHook(() => usePrDetails('p1', { number: 3 }));
    await settle();
    await prDetails.refresh({ projectId: 'p1', number: 3 }).catch(() => undefined);
    expect(h.result).toEqual({ details: details('a'), error: 'rate limited' });
    await prDetails.refresh({ projectId: 'p1', number: 3 });
    expect(h.result).toEqual({ details: details('b'), error: null });
  });

  // R3: the old hook kept one error for whichever PR it showed.
  it("another PR's details or error never show for this one", async () => {
    api.prDetails = vi.fn(({ number }: { number: number }) =>
      Promise.resolve(number === 3 ? { success: false, error: 'late' } : ok(details('four'))),
    ) as unknown as typeof api.prDetails;
    const { renderHook, usePrDetails } = fresh();
    const h = renderHook((p: Shown) => usePrDetails('p1', p.pr), { pr: { number: 3 } } as Shown);
    await settle();
    expect(h.result.error).toBe('late');
    h.rerender({ pr: { number: 4 } });
    expect(h.result).toEqual({ details: null, error: null });
    await settle();
    expect(h.result).toEqual({ details: details('four'), error: null });
    h.rerender({ pr: null });
    expect(h.result).toEqual({ details: null, error: null });
  });
});

describe('the task readers', () => {
  it("useBranchPrs is undefined until the task's PRs are looked up, which reading them starts", async () => {
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr(7)])));
    const { renderHook, useBranchPrs } = fresh();
    const h = renderHook(() => useBranchPrs('t1'));
    expect(h.result).toBeUndefined();
    await settle();
    expect(h.result).toEqual({ current: [pr(7)], all: [pr(7)] });
    expect(api.prForCheckout).toHaveBeenCalledTimes(1);
    // A second reader of the same task asks nothing more.
    renderHook(() => useBranchPrs('t1'));
    await settle();
    expect(api.prForCheckout).toHaveBeenCalledTimes(1);
  });

  it('useBranchPrs says a connection is missing or refused, where a failed lookup keeps the PRs', async () => {
    const notConfigured = {
      success: false,
      error: 'Azure DevOps not configured',
      code: 'NOT_CONFIGURED',
    };
    const offline = { success: false, error: 'getaddrinfo ENOTFOUND', code: 'UNKNOWN' };
    api.prForCheckout = vi
      .fn()
      .mockResolvedValueOnce(ok([pr(7)]))
      .mockResolvedValueOnce(offline)
      .mockResolvedValueOnce(notConfigured)
      .mockResolvedValueOnce({ success: false, error: 'rejected', code: 'UNAUTHORIZED' });
    const { renderHook, useBranchPrs, branchPrs } = fresh();
    const h = renderHook(() => useBranchPrs('t1'));
    await settle();
    await branchPrs.refresh('t1').catch(() => {});
    expect(h.result).toEqual({ current: [pr(7)], all: [pr(7)] });
    await branchPrs.refresh('t1');
    expect(h.result).toEqual({ current: [], all: [], unreachable: 'not-configured' });
    await branchPrs.refresh('t1');
    expect(h.result).toEqual({ current: [], all: [], unreachable: 'reconnect' });
  });

  it('useProjectPrList says a connection is missing or refused, not that the listing failed', async () => {
    api.prListProject = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'x', code: 'NOT_CONFIGURED' })
      .mockResolvedValueOnce({ success: false, error: 'x', code: 'UNAUTHORIZED' });
    const { renderHook, useProjectPrList, projectPrList } = fresh();
    const h = renderHook(() => useProjectPrList('p1'));
    await settle();
    expect(h.result.listing).toEqual({ prs: [], error: null, unreachable: 'not-configured' });
    await projectPrList.refresh('p1');
    expect(h.result.listing?.unreachable).toBe('reconnect');
  });

  it('useTaskPrs says undefined for the mode until main has, and refresh lists again', async () => {
    const mode = { provider: 'github' as const, number: 4 };
    api.prReviewRelevant = vi.fn(() => Promise.resolve(ok({ relevant: null, mode })));
    const { renderHook, useTaskPrs } = fresh();
    const h = renderHook(() => useTaskPrs({ id: 't1' }));
    expect(h.result).toMatchObject({ relevant: null, mode: undefined });
    await settle();
    expect(h.result.mode).toEqual(mode);
    h.result.refresh();
    await settle();
    expect(api.prReviewRelevant).toHaveBeenCalledTimes(2);
  });

  // R2, through the readers.
  it("usePrReview reads the task's own project and checkout", async () => {
    api.prReviewLoad = vi.fn(({ projectId }: { projectId: string }) =>
      Promise.resolve(ok(review(12, { title: projectId }))),
    ) as unknown as typeof api.prReviewLoad;
    const { renderHook, usePrReview, reloadPrReview } = fresh();
    await reloadPrReview({ projectId: 'pX', cwd: '/wt/tX', number: 12 });
    const h = renderHook(() => usePrReview({ projectId: 'pY', cwd: '/wt/tY', number: 12 }));
    // X's #12 is loaded; Y's reader shows nothing until Y's own lands.
    expect(h.result).toBeNull();
    await settle();
    expect(h.result?.title).toBe('pY');
  });

  it('useReviewData names a failed fetch, keeping the review, and clears it on the next good one', async () => {
    api.prReviewLoad = vi
      .fn()
      .mockResolvedValueOnce(ok(review(4)))
      .mockResolvedValueOnce({ success: false, error: 'offline' })
      .mockResolvedValue(ok(review(4, { head: 'h2' })));
    const { renderHook, useReviewData, reloadPrReview } = fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    const h = renderHook(() =>
      useReviewData({ taskId: 't1', ...target, target: { provider: 'github', number: 4 } }),
    );
    expect(h.result).toEqual({ review: null, marks: {}, error: null });
    await settle();
    expect(h.result.review).toEqual(review(4));
    await reloadPrReview(target);
    expect(h.result).toMatchObject({ review: review(4), error: 'offline' });
    await reloadPrReview(target);
    expect(h.result).toMatchObject({ review: review(4, { head: 'h2' }), error: null });
  });

  it('a held review reads by project and checkout without a fetch, and its data changing is heard, its status not', async () => {
    api.prReviewLoad = vi.fn(() => Promise.resolve(ok(review(4))));
    const { heldPrReview, onPrReviewData, reloadPrReview } = fresh();
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 4 };
    const heard = vi.fn();
    const stop = onPrReviewData(heard);
    expect(heldPrReview(target)).toBeNull();
    expect(api.prReviewLoad).not.toHaveBeenCalled();
    await reloadPrReview(target);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heldPrReview(target)).toEqual(review(4));
    expect(heldPrReview({ ...target, projectId: 'p2' })).toBeNull();
    // A reload that changes only the status (it failed; the review stays) is no change.
    api.prReviewLoad = vi.fn(() => Promise.resolve({ success: false, error: 'offline' }));
    await reloadPrReview(target);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });
});
