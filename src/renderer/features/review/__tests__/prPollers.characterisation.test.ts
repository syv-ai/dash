/*
 * Characterisation of the hooks that drive the PR caches before 9.2–9.3 move
 * their polling into one poller: useReviewData (the Review view's 60 s
 * reload) and useTaskPrs (what re-lists a task's relevant PRs). The stores
 * are stood in for, so each test pins only what the hook asks of them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  const load = vi.fn(async (_p: string, _cwd: string, _n: number, _o?: { force?: boolean }) => ({
    ok: true as const,
  }));
  const loadViewed = vi.fn(async (_t: string, _p: string, _n: number) => {});
  const loadPrs = vi.fn(async (_t: string) => {});
  const useGit = harnessedStore(
    createStore(() => ({
      prByTask: {} as Record<string, Array<Record<string, unknown>>>,
      branchByTask: {} as Record<string, string>,
    })),
  );
  return {
    load,
    loadViewed,
    loadPrs,
    useGit,
    usePrReviews: harnessedStore(
      createStore(() => ({
        byPr: {} as Record<string, { head: string; state: string }>,
        viewed: {} as Record<string, Record<string, string>>,
        prs: {} as Record<string, { relevant: unknown; mode: unknown }>,
        load,
        loadViewed,
        loadPrs,
      })),
    ),
  };
});

vi.mock('@renderer/features/git', () => ({
  useGit: s.useGit,
  useTaskBranch: (t: { id: string; branch: string }) =>
    s.useGit((st) => st.branchByTask[t.id] ?? t.branch),
}));
vi.mock('../prReviewStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prReviewStore')>()),
  usePrReviews: s.usePrReviews,
}));

const { useReviewData, REVIEW_RELOAD_MS } = await import('../useReviewData');
const { useTaskPrs } = await import('../useTaskPrs');

let visibility: 'visible' | 'hidden' = 'visible';
const focusListeners = new Set<() => void>();

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  focusListeners.clear();
  (globalThis as unknown as { document: unknown }).document = {
    get visibilityState() {
      return visibility;
    },
  };
  (globalThis as unknown as { window: unknown }).window = {
    addEventListener: (_e: string, fn: () => void) => focusListeners.add(fn),
    removeEventListener: (_e: string, fn: () => void) => focusListeners.delete(fn),
  };
  s.load.mockClear();
  s.loadViewed.mockClear();
  s.loadPrs.mockClear();
  s.useGit.setState({ prByTask: {}, branchByTask: {} });
  s.usePrReviews.setState({ byPr: {}, viewed: {}, prs: {} });
});
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  delete (globalThis as unknown as { document?: unknown }).document;
  delete (globalThis as unknown as { window?: unknown }).window;
});

const target = { provider: 'github' as const, number: 4 };
const mountReview = () =>
  renderHook(() => useReviewData({ taskId: 't1', projectId: 'p1', cwd: '/wt/t1', target }));

describe('useReviewData (the review poll)', () => {
  it('loads the PR and its viewed marks on mount, then every 60 s', async () => {
    mountReview();
    expect(s.load).toHaveBeenCalledWith('p1', '/wt/t1', 4, { force: false });
    expect(s.loadViewed).toHaveBeenCalledWith('t1', 'github', 4);
    await vi.advanceTimersByTimeAsync(REVIEW_RELOAD_MS);
    expect(s.load).toHaveBeenCalledTimes(2);
  });

  it('the review poll pauses when the window is hidden', async () => {
    mountReview();
    visibility = 'hidden';
    await vi.advanceTimersByTimeAsync(REVIEW_RELOAD_MS * 3);
    expect(s.load).toHaveBeenCalledTimes(1);
    visibility = 'visible';
    await vi.advanceTimersByTimeAsync(REVIEW_RELOAD_MS);
    expect(s.load).toHaveBeenCalledTimes(2);
  });

  it('reloads at once when the window regains focus, and stops on unmount', async () => {
    const h = mountReview();
    for (const fn of focusListeners) fn();
    expect(s.load).toHaveBeenCalledTimes(2);
    h.unmount();
    expect(focusListeners.size).toBe(0);
    await vi.advanceTimersByTimeAsync(REVIEW_RELOAD_MS * 2);
    expect(s.load).toHaveBeenCalledTimes(2);
  });

  it("forces one reload when the task's PR lookup sees a head past the loaded one", () => {
    s.usePrReviews.setState({ byPr: { 'github:4': { head: 'h1', state: 'open' } } });
    mountReview();
    s.load.mockClear();
    s.useGit.setState({ prByTask: { t1: [{ provider: 'github', number: 4, headSha: 'h2' }] } });
    expect(s.load).toHaveBeenCalledTimes(1);
    expect(s.load).toHaveBeenCalledWith('p1', '/wt/t1', 4, { force: true });
    // The forge still answering the old head doesn't retry for the same detected head.
    s.usePrReviews.setState({ byPr: { 'github:4': { head: 'h1', state: 'open' } } });
    s.useGit.setState({ prByTask: { t1: [{ provider: 'github', number: 4, headSha: 'h2' }] } });
    expect(s.load).toHaveBeenCalledTimes(1);
  });

  it('reports a failed load as its error, cleared by the next good one', async () => {
    s.load.mockResolvedValueOnce({ ok: false, error: 'offline' } as never);
    const h = mountReview();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.result.error).toBe('offline');
    await vi.advanceTimersByTimeAsync(REVIEW_RELOAD_MS);
    expect(h.result.error).toBeNull();
  });
});

describe('useTaskPrs (what re-lists a task’s relevant PRs)', () => {
  const t1 = { id: 't1', branch: 'feature', projectId: 'p1' };

  it('lists on mount, on a task switch, a branch change and a change in its PRs’ states; never on a timer', async () => {
    const h = renderHook((p: { id: string }) => useTaskPrs({ ...t1, id: p.id }), { id: 't1' });
    expect(s.loadPrs).toHaveBeenLastCalledWith('t1');
    h.rerender({ id: 't2' });
    expect(s.loadPrs).toHaveBeenLastCalledWith('t2');
    expect(s.loadPrs).toHaveBeenCalledTimes(2);
    s.useGit.setState({ branchByTask: { t2: 'renamed' } });
    expect(s.loadPrs).toHaveBeenCalledTimes(3);
    s.useGit.setState({ prByTask: { t2: [{ number: 4, state: 'open' }] } });
    expect(s.loadPrs).toHaveBeenCalledTimes(4);
    s.useGit.setState({ prByTask: { t2: [{ number: 4, state: 'merged' }] } });
    expect(s.loadPrs).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(s.loadPrs).toHaveBeenCalledTimes(5);
  });

  it("lists again when the review-mode PR's loaded state changes", () => {
    s.usePrReviews.setState({
      prs: { t1: { relevant: null, mode: target } },
      byPr: { 'github:4': { head: 'h', state: 'open' } },
    });
    const h = renderHook(() => useTaskPrs(t1));
    expect(h.result.mode).toEqual(target);
    s.loadPrs.mockClear();
    s.usePrReviews.setState({ byPr: { 'github:4': { head: 'h', state: 'merged' } } });
    expect(s.loadPrs).toHaveBeenCalledTimes(1);
  });

  it('says undefined for the mode until main has, and refresh lists again', () => {
    const h = renderHook(() => useTaskPrs(t1));
    expect(h.result).toMatchObject({ relevant: null, mode: undefined });
    h.result.refresh();
    expect(s.loadPrs).toHaveBeenCalledTimes(2);
  });
});
