/*
 * The one PR poller and its refetch rules. Replaces the pins on the pollers
 * it took over (9.3): gitStore.detectPr's 30 s poll and debounce, the
 * sidebar's 5 min interval (#132), useReviewData's 60 s reload (#143) and
 * useTaskPrs's relisting effect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { GitStatus } from '@shared/git';
import type { PrReview, PullRequestInfo } from '@shared/pr';
import type { Project, Task } from '@shared/types';
// Transforms the graph at collection, which no test's timeout bounds.
import '../prSync';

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

const proj = (id: string): Project =>
  ({ id, name: id, path: `/p/${id}`, isGitRepo: true, gitBranch: 'main' }) as Project;
const task = (id: string, over: Partial<Task> = {}): Task =>
  ({ id, projectId: 'p1', name: id, branch: 'feature', path: `/wt/${id}`, ...over }) as Task;
const pr = (number: number, over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  number,
  title: `PR ${number}`,
  url: `u${number}`,
  state: 'open',
  provider: 'github',
  current: true,
  ...over,
});
const review = (over: Partial<PrReview> = {}): PrReview =>
  ({
    provider: 'github',
    number: 4,
    base: 'b',
    head: 'h1',
    state: 'open',
    threads: [],
    ...over,
  }) as PrReview;
const status = (over: Partial<GitStatus> = {}): GitStatus =>
  ({
    branch: 'feature',
    headSha: 'a',
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    files: [],
    ...over,
  }) as GitStatus;
const ok = (data: unknown) => ({ success: true, data });
const mode = { provider: 'github' as const, number: 4 };

/** What the clock reads of the window, and who listens for which of its events. */
const win = { hidden: false, focused: true, listeners: new Map<string, Set<() => void>>() };
const listen = (event: string, fn: () => void) => {
  const set = win.listeners.get(event) ?? new Set();
  win.listeners.set(event, set);
  set.add(fn);
};
const unlisten = (event: string, fn: () => void) => void win.listeners.get(event)?.delete(fn);
const fire = (...events: string[]) => {
  for (const event of events) for (const fn of [...(win.listeners.get(event) ?? [])]) fn();
};
/** Back in front, as Dash sees it after another app: visible and focused. */
const comeBack = () => {
  win.hidden = false;
  win.focused = true;
  fire('visibilitychange', 'focus');
};

let api: ReturnType<typeof makeElectronApiMock>;
let stop: (() => void) | null = null;

/** Boot the poller with task `t1` (and `t2`) of project `p1`, `t1` active. */
async function start(tasks: Task[] = [task('t1'), task('t2')]) {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  useProjects.setState({
    projects: [proj('p1')],
    tasksByProject: { p1: tasks },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  const { gitStatus, useGit } = await import('@renderer/features/git');
  const store = await import('../prStore');
  const { useReviewModes } = await import('../reviewMode');
  const { installPrSync, PR_POLL_MS } = await import('../prSync');
  stop = installPrSync();
  // The first lookups, for the task found active.
  await vi.advanceTimersByTimeAsync(0);
  for (const fn of [api['pr:forCheckout'], api['prReview:relevant'], api['prReview:load']]) {
    vi.mocked(fn).mockClear();
  }
  return { gitStatus, useProjects, useGit, useReviewModes, PR_POLL_MS, ...store };
}

/** The first argument of each call to a bridge method. */
const asked = (method: unknown) =>
  vi.mocked(method as (a: Record<string, string>) => unknown).mock.calls.map(([a]) => a);
const lookups = () => asked(api['pr:forCheckout']).map((a) => a.cwd);
const listings = () => asked(api['prReview:relevant']).map((a) => a.taskId);
const loads = () => vi.mocked(api['prReview:load']).mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  api = makeElectronApiMock();
  api['prReview:load'] = vi.fn(() => Promise.resolve(ok(review())));
  api['git:currentBranch'] = vi.fn(() => Promise.resolve(ok('feature')));
  // Main keeps each task's review mode, and says it with the task's listing.
  const modes = new Map<string, unknown>();
  api['prReview:setMode'] = vi.fn(({ taskId, pr }: { taskId: string; pr: unknown }) => {
    modes.set(taskId, pr);
    return Promise.resolve(ok(undefined));
  }) as unknown as (typeof api)['prReview:setMode'];
  api['prReview:relevant'] = vi.fn(({ taskId }: { taskId: string }) =>
    Promise.resolve(ok({ relevant: null, mode: modes.get(taskId) ?? null })),
  ) as unknown as (typeof api)['prReview:relevant'];
  const window = installWindow(api) && (globalThis as unknown as { window: object }).window;
  Object.assign(window, { addEventListener: listen, removeEventListener: unlisten });
  Object.assign(win, { hidden: false, focused: true });
  win.listeners.clear();
  (globalThis as unknown as { document: unknown }).document = {
    get hidden() {
      return win.hidden;
    },
    hasFocus: () => win.focused,
    addEventListener: listen,
    removeEventListener: unlisten,
  };
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  delete (globalThis as unknown as { document?: unknown }).document;
  resetWindow();
});

describe('the one PR poller', () => {
  it('one timer per period regardless of how many views are mounted', async () => {
    const { branchPrs, taskRelevant, prReviews } = await start();
    const timers = vi.getTimerCount();
    // Branch PRs, the review, the sweep.
    expect(timers).toBe(3);
    // Views are subscriptions to the cache: they start no timer of their own.
    const views = [
      branchPrs.subscribe('t1', () => {}),
      branchPrs.subscribe('t2', () => {}),
      taskRelevant.subscribe('t1', () => {}),
      prReviews.subscribe({ projectId: 'p1', cwd: '/wt/t1', number: 4 }, () => {}),
    ];
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(timers);
    for (const leave of views) leave();
    stop?.();
    stop = null;
    expect(vi.getTimerCount()).toBe(0);
  });

  // #132: the sidebar's interval closed over the projects and tasks of when it was set.
  it('the poll reads the current projects and tasks, not the ones at subscribe time', async () => {
    const { useProjects, PR_POLL_MS } = await start();
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(lookups()).toEqual(['/wt/t1']);
    // The worktree moved: a change the old poll's signature left out.
    useProjects.setState({ tasksByProject: { p1: [task('t1', { path: '/moved' }), task('t2')] } });
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['pr:forCheckout']).mockClear();
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(lookups()).toEqual(['/moved']);
  });

  it("looks up the active task every 30 s and its review-mode PR's review every 60 s", async () => {
    const { useReviewModes, PR_POLL_MS } = await start();
    expect(PR_POLL_MS).toBe(30_000);
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    // Entering the mode loads its review at once.
    expect(api['prReview:load']).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt/t1',
      number: 4,
    });
    expect(loads()).toBe(1);
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(lookups()).toEqual(['/wt/t1']);
    expect(loads()).toBe(1);
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(lookups()).toEqual(['/wt/t1', '/wt/t1']);
    expect(loads()).toBe(2);
    // Normal mode: no review to reload.
    useReviewModes.getState().setMode('t1', null);
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 2);
    expect(loads()).toBe(2);
  });

  it('every 5 min, looks up every task a view shows and no others', async () => {
    const { branchPrs, PR_POLL_MS } = await start([task('t1'), task('t2'), task('t3')]);
    const leave = branchPrs.subscribe('t2', () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t2']);
    vi.mocked(api['pr:forCheckout']).mockClear();
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 9);
    expect(lookups()).toEqual(Array(9).fill('/wt/t1'));
    vi.mocked(api['pr:forCheckout']).mockClear();
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(lookups().sort()).toEqual(['/wt/t1', '/wt/t2']);
    leave();
  });

  it("recovers without Check again: back in Dash, the active task's poll replaces a gh offer with the PRs", async () => {
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve({ success: false, error: 'x', code: 'GH_SIGNED_OUT' }),
    );
    const { branchPrs, PR_POLL_MS } = await start();
    await branchPrs.refresh('t1');
    expect(branchPrs.get('t1').data?.unreachable).toBe('gh-signed-out');
    // Signed in in a terminal, away from Dash.
    win.focused = false;
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(ok({ prs: [pr(7)], linked: [] })));
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 2);
    expect(lookups()).toEqual([]);
    comeBack();
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t1']);
    expect(branchPrs.get('t1').data).toEqual({ current: [pr(7)], all: [pr(7)], linked: [] });
  });

  // #143: the review poll paused only when hidden, on its own interval.
  it('rests while Dash is in the background and catches up once on the way back', async () => {
    const { useReviewModes, PR_POLL_MS } = await start();
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['prReview:load']).mockClear();
    win.focused = false;
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 6);
    expect(lookups()).toEqual([]);
    expect(loads()).toBe(0);
    comeBack();
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t1']);
    win.hidden = true;
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 4);
    expect(lookups()).toEqual(['/wt/t1']);
  });

  it('reloads the review at once when the window regains focus', async () => {
    const { useReviewModes } = await start();
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['prReview:load']).mockClear();
    win.focused = false;
    fire('blur');
    await vi.advanceTimersByTimeAsync(10_000);
    comeBack();
    await vi.advanceTimersByTimeAsync(0);
    expect(loads()).toBe(1);
    // In normal mode a focus reloads nothing.
    useReviewModes.getState().setMode('t1', null);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['prReview:load']).mockClear();
    fire('focus');
    await vi.advanceTimersByTimeAsync(0);
    expect(loads()).toBe(0);
  });

  it('each poll catches up on its own: the review after 10 min hidden, whatever the tick count', async () => {
    const { useReviewModes } = await start();
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['prReview:load']).mockClear();
    vi.mocked(api['pr:forCheckout']).mockClear();
    win.hidden = true;
    fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // Shown again with no focus event: only the clock's catch-up runs.
    win.hidden = false;
    fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t1']);
    expect(loads()).toBe(1);
  });

  it('after 30 min away, the coming back sweeps the shown tasks', async () => {
    const { branchPrs } = await start([task('t1'), task('t2'), task('t3')]);
    const leave = branchPrs.subscribe('t2', () => {});
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['pr:forCheckout']).mockClear();
    win.focused = false;
    fire('blur');
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(lookups()).toEqual([]);
    comeBack();
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups().sort()).toEqual(['/wt/t1', '/wt/t2']);
    leave();
  });

  it('stops everything on teardown', async () => {
    const { useProjects, PR_POLL_MS } = await start();
    stop?.();
    stop = null;
    useProjects.setState({ activeTaskId: 't2' });
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 10);
    expect(lookups()).toEqual([]);
    expect(listings()).toEqual([]);
  });
});

describe('what refetches on a change', () => {
  it("a task switch looks up and lists the new task at once; a task found in review mode loads its PR's review", async () => {
    api['prReview:relevant'] = vi.fn(({ taskId }: { taskId: string }) =>
      Promise.resolve(ok({ relevant: null, mode: taskId === 't2' ? mode : null })),
    ) as unknown as (typeof api)['prReview:relevant'];
    const { useProjects } = await start();
    useProjects.setState({ activeTaskId: 't2' });
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t2']);
    // Once for the switch, once more as the mode PR's review first loads.
    expect(listings()).toEqual(['t2', 't2']);
    expect(api['prReview:load']).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt/t2',
      number: 4,
    });
    // Any other change to the projects store asks nothing.
    useProjects.setState({ projects: [proj('p1'), proj('p2')] });
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t2']);
  });

  it("lists the task's relevant PRs again on a branch change and a change in its PRs' states; never on a timer", async () => {
    const { useGit, PR_POLL_MS } = await start();
    api['git:currentBranch'] = vi.fn(() => Promise.resolve(ok('renamed')));
    useGit.setState({ branchByTask: { t1: 'renamed' } });
    expect(listings()).toEqual(['t1']);
    // Another task's branch: not this one's listing.
    useGit.setState({ branchByTask: { t1: 'renamed', t2: 'other' } });
    expect(listings()).toEqual(['t1']);
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(ok({ prs: [pr(4)], linked: [] })));
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(listings()).toEqual(['t1', 't1']);
    // The same PRs with new checks: no relisting.
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve(ok({ prs: [pr(4, { ci: 'passing' })], linked: [] })),
    );
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(listings()).toEqual(['t1', 't1']);
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve(ok({ prs: [pr(4, { state: 'merged' })], linked: [] })),
    );
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(listings()).toEqual(['t1', 't1', 't1']);
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 20);
    expect(listings()).toEqual(['t1', 't1', 't1']);
  });

  it("a HEAD move looks the task's PRs up again; a burst folds into the lookup under way and one after it", async () => {
    const answers: Array<(v: unknown) => void> = [];
    api['pr:forCheckout'] = vi.fn(
      () => new Promise((resolve) => answers.push(resolve)),
    ) as unknown as (typeof api)['pr:forCheckout'];
    const { gitStatus } = await start();
    answers.length = 0;
    const at = (over: Partial<GitStatus>) => gitStatus.set('/wt/t1', status(over));
    at({});
    // A file edit is not a HEAD move.
    at({ files: [{ path: 'a' }] as GitStatus['files'] });
    expect(lookups()).toEqual([]);
    at({ headSha: 'b' });
    at({ headSha: 'c' });
    at({ headSha: 'd', ahead: 1 });
    expect(lookups()).toEqual(['/wt/t1']);
    answers[0]!(ok({ prs: [], linked: [] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t1', '/wt/t1']);
    answers[1]!(ok({ prs: [], linked: [] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t1', '/wt/t1']);
    // Another folder's status (the task just switched from) moves nothing.
    gitStatus.set('/wt/t2', status({ headSha: 'z' }));
    expect(lookups()).toEqual(['/wt/t1', '/wt/t1']);
  });

  it('a lookup owed by a HEAD move is not made after teardown', async () => {
    const answers: Array<(v: unknown) => void> = [];
    api['pr:forCheckout'] = vi.fn(
      () => new Promise((resolve) => answers.push(resolve)),
    ) as unknown as (typeof api)['pr:forCheckout'];
    const { gitStatus } = await start();
    answers.length = 0;
    const at = (headSha: string) => gitStatus.set('/wt/t1', status({ headSha }));
    at('a');
    at('b');
    at('c');
    expect(lookups()).toEqual(['/wt/t1']);
    stop?.();
    stop = null;
    answers[0]!(ok({ prs: [], linked: [] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups()).toEqual(['/wt/t1']);
  });

  it("forces one review reload when the lookup sees the mode PR's head past the loaded one", async () => {
    const { useReviewModes, PR_POLL_MS } = await start();
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads()).toBe(1);
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve(ok({ prs: [pr(4, { headSha: 'h2' })], linked: [] })),
    );
    await vi.advanceTimersByTimeAsync(PR_POLL_MS);
    expect(loads()).toBe(2);
    // The forge still answering the old head doesn't retry for the same detected head.
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve(ok({ prs: [pr(4, { headSha: 'h2', ci: 'passing' })], linked: [] })),
    );
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 3);
    // The 60 s reloads only (at 60 s and 120 s).
    expect(loads()).toBe(4);
  });

  it("lists again when the review-mode PR's loaded state changes", async () => {
    const { useReviewModes, PR_POLL_MS } = await start();
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    // The first load (no state before it) lists once.
    expect(listings()).toEqual(['t1']);
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 2);
    expect(listings()).toEqual(['t1']);
    api['prReview:load'] = vi.fn(() => Promise.resolve(ok(review({ state: 'merged' }))));
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 2);
    expect(listings()).toEqual(['t1', 't1']);
  });

  it("tells the mode when its PR's review loads or its range moves, not on a reload at the same range", async () => {
    const { useReviewModes, PR_POLL_MS } = await start();
    const moved = vi.spyOn(useReviewModes.getState(), 'headMoved');
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    expect(moved.mock.calls).toEqual([['t1', { base: 'b', head: 'h1' }]]);
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 2);
    expect(moved).toHaveBeenCalledTimes(1);
    api['prReview:load'] = vi.fn(() => Promise.resolve(ok(review({ head: 'h2' }))));
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 2);
    expect(moved.mock.calls[1]).toEqual(['t1', { base: 'b', head: 'h2' }]);
  });

  it("entering review mode loads the task's viewed marks and summary on the PR with its review", async () => {
    const { useReviewModes } = await start();
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    expect(api['prReview:viewed']).toHaveBeenCalledWith({
      taskId: 't1',
      provider: 'github',
      number: 4,
    });
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(1);
    expect(api['prReview:getSummary']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      provider: 'github',
      number: 4,
    });
  });

  it('two tasks in one folder reviewing one PR each load their own marks and summary', async () => {
    const shared = [task('t1', { path: '/p/p1' }), task('t2', { path: '/p/p1' })];
    const { useProjects, useReviewModes } = await start(shared);
    useReviewModes.getState().setMode('t1', mode);
    useReviewModes.getState().setMode('t2', mode);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api['prReview:viewed']).mockClear();
    vi.mocked(api['prReview:getSummary']).mockClear();
    useProjects.setState({ activeTaskId: 't2' });
    await vi.advanceTimersByTimeAsync(0);
    const theirs = { taskId: 't2', provider: 'github', number: 4 };
    expect(api['prReview:viewed']).toHaveBeenCalledExactlyOnceWith(theirs);
    expect(api['prReview:getSummary']).toHaveBeenCalledExactlyOnceWith(theirs);
  });

  it('asks again for viewed marks that failed to load, with the review’s poll, until they are in', async () => {
    api['prReview:viewed'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'busy' })
      .mockResolvedValue(ok({ 'a.ts': 'blob' }));
    const { useReviewModes } = await start();
    const { REVIEW_POLL_MS } = await import('../prSync');
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(2);
    // Loaded: the poll leaves them alone.
    await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(2);
  });

  it('keeps asking after a failed load though the person marked a file and typed a summary meanwhile', async () => {
    api['prReview:viewed'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'busy' })
      .mockResolvedValue(ok({ 'a.ts': 'blob', 'b.ts': 'blob' }));
    api['prReview:getSummary'] = vi
      .fn()
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue(ok(null));
    const { useReviewModes } = await start();
    const { REVIEW_POLL_MS } = await import('../prSync');
    const { useReviewSession, reviewKey } = await import('../reviewSession');
    useReviewModes.getState().setMode('t1', mode);
    await vi.advanceTimersByTimeAsync(0);
    // Both are present now, neither from main.
    useReviewSession.getState().setViewed('t1', 'github', 4, 'b.ts', 'blob');
    useReviewSession.getState().setSummary('t1', 'github', 4, 'LGTM');
    await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(2);
    expect(api['prReview:getSummary']).toHaveBeenCalledTimes(2);
    expect(useReviewSession.getState().viewed[reviewKey('t1', 'github', 4)]).toEqual({
      'a.ts': 'blob',
      'b.ts': 'blob',
    });
    // Loaded: the poll leaves them alone.
    await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(2);
    expect(api['prReview:getSummary']).toHaveBeenCalledTimes(2);
  });

  it("another task's lookups and reviews move nothing for the active one", async () => {
    const { branchPrs, reloadPrReview } = await start();
    api['pr:forCheckout'] = vi.fn(() =>
      Promise.resolve(ok({ prs: [pr(4, { state: 'merged' })], linked: [] })),
    );
    await branchPrs.refresh('t2');
    await reloadPrReview({ projectId: 'p1', cwd: '/wt/t2', number: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(listings()).toEqual([]);
  });

  it('with no active task the timer asks nothing', async () => {
    const { useProjects, PR_POLL_MS } = await start();
    useProjects.setState({ activeTaskId: null });
    await vi.advanceTimersByTimeAsync(PR_POLL_MS * 4);
    expect(lookups()).toEqual([]);
    expect(listings()).toEqual([]);
  });

  it("a save failing before main said a task's mode lists the task again, which brings main's", async () => {
    const { useReviewModes } = await start();
    api['prReview:setMode'] = vi.fn(() =>
      Promise.resolve({ success: false, error: 'db locked' }),
    ) as unknown as (typeof api)['prReview:setMode'];
    // t2 was never listed: its mode is unknown.
    useReviewModes.getState().setMode('t2', mode);
    await vi.advanceTimersByTimeAsync(0);
    expect(listings()).toEqual(['t2']);
    expect(useReviewModes.getState().modes.t2).toBeNull();
  });
});

describe('headMovedPast', () => {
  it('holds only when both heads are known and differ', async () => {
    const { headMovedPast } = await import('../prSync');
    expect(headMovedPast('b', 'a')).toBe(true);
    expect(headMovedPast('a', 'a')).toBe(false);
    expect(headMovedPast(undefined, 'a')).toBe(false);
    expect(headMovedPast('b', null)).toBe(false);
  });
});
