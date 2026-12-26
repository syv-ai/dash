import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrReview, PrReviewComment, PrReviewThread } from '@shared/pr';
import type { Project, Task } from '@shared/types';
import '../module';

/*
 * The toasts the notifications module raises from the stores and main: each
 * fires once per new item.
 */

const s = vi.hoisted(() => ({
  toast: {
    offer: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    custom: vi.fn(),
    fromMain: vi.fn(),
  },
  load: vi.fn(),
  /** The one bundled release note, unless a test bundles more. */
  note: { version: '0.26.0', headline: 'A headline', summary: 'A summary.', steps: [] },
  notes: [] as unknown[],
  /** Who listens to the PR cache's lookups (`onBranchPrs`). */
  heard: new Set<(taskId: string, prs: { current: unknown[]; all: unknown[] }) => void>(),
}));

vi.mock('@renderer/platform/toast', () => ({ toast: s.toast, setToastPolicy: vi.fn() }));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));
vi.mock('@renderer/features/conversation/browser', () => ({ typeIntoTask: vi.fn() }));
// Only the IPC-backed edges are doubled: the review-notice rule is the real one.
vi.mock('@renderer/features/review', async (actual) => ({
  ...(await actual<typeof import('@renderer/features/review')>()),
  reloadPrReview: s.load,
  onBranchPrs: (
    listener: (taskId: string, prs: { current: unknown[]; all: unknown[] }) => void,
  ) => {
    s.heard.add(listener);
    return () => s.heard.delete(listener);
  },
}));
vi.mock('../releaseNotes', async (actual) => ({
  ...(await actual<typeof import('../releaseNotes')>()),
  bundledNotes: s.notes,
}));

const proj = (id: string): Project => ({ id, name: id, path: `/p/${id}` }) as Project;
const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId: 'p1',
    name: `name-${id}`,
    branch: id,
    path: `/w/${id}`,
    useWorktree: false,
    ...over,
  }) as Task;
const pr = (number: number, state: string) => ({ number, state }) as never;
/** A review thread holding comments with these ids. */
const thread = (resolved: boolean, ...ids: string[]) =>
  ({ id: ids.join(), resolved, comments: ids.map((id) => ({ id, body: id })) }) as PrReviewThread;
/** PR #9's review, as `reloadPrReview` loads it. */
const review = (...threads: PrReviewThread[]) => ({
  ok: true,
  review: { number: 9, threads, conversation: [] as PrReviewComment[] } as PrReview,
});
/** A lookup finds these PRs for each task, as the PR cache tells it. */
const found = (byTask: Record<string, unknown[]>) => {
  for (const [taskId, prs] of Object.entries(byTask)) {
    for (const listener of [...s.heard]) listener(taskId, { current: prs, all: prs });
  }
};

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
let localStorage: ReturnType<typeof installWindow>;
let stop: (() => void) | null;

async function boot(seed: Record<string, string> = {}) {
  vi.resetModules();
  for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
  const platform = await import('@renderer/platform');
  const { useProjects } = await import('@renderer/state/projects');
  const { useSettings } = await import('@renderer/state/settings');
  void useSettings.persist.rehydrate();
  const { useTokenStats } = await import('@renderer/features/usage');
  const { useGit } = await import('@renderer/features/git');
  const { notificationsModule } = await import('../module');
  useProjects.setState({
    projects: [proj('p1')],
    // t1 in its own worktree, t2 in the project's checkout.
    tasksByProject: { p1: [task('t1', { useWorktree: true }), task('t2')] },
  });
  stop = platform.runInit(notificationsModule.init);
  return { bus: platform.bus, useProjects, useSettings, useTokenStats, useGit };
}

beforeEach(() => {
  vi.clearAllMocks();
  s.load.mockReset().mockResolvedValue({ ok: false });
  s.heard.clear();
  api = makeElectronApiMock() as typeof api;
  api['app:getVersion'] = vi.fn(() => Promise.resolve({ success: true, data: '' }));
  localStorage = installWindow(api);
  stop = null;
});
afterEach(() => {
  stop?.();
  resetWindow();
});

describe('merged PRs', () => {
  it('a merged PR toasts once', async () => {
    await boot();
    found({ t1: [pr(7, 'open')] });
    found({ t1: [pr(7, 'merged')] });
    found({ t1: [pr(7, 'merged')] });
    expect(s.toast.offer).toHaveBeenCalledTimes(1);
    expect(s.toast.offer).toHaveBeenCalledWith(
      'PR #7 merged',
      expect.objectContaining({ key: 'pr-merged:t1' }),
    );
  });

  it("a merge from the project's own checkout is told, with no offer to archive", async () => {
    await boot();
    found({ t2: [pr(8, 'open')] });
    found({ t2: [pr(8, 'merged')] });
    expect(s.toast.offer).not.toHaveBeenCalled();
    expect(s.toast.info).toHaveBeenCalledTimes(1);
    expect(s.toast.info).toHaveBeenCalledWith(
      'PR #8 merged',
      expect.objectContaining({ key: 'pr-merged:t2' }),
    );
  });

  it('a PR already merged at boot does not toast', async () => {
    await boot();
    found({ t1: [pr(7, 'merged')] });
    expect(s.toast.offer).not.toHaveBeenCalled();
  });

  it('a merge made while Dash was closed toasts on the next launch', async () => {
    await boot({ prStatesSeen: JSON.stringify({ t1: '7:open' }) });
    found({ t1: [pr(7, 'merged')] });
    expect(s.toast.offer).toHaveBeenCalledTimes(1);
  });
});

describe('review comments', () => {
  const open = { t1: [pr(9, 'open')] };

  it('a new comment in an unresolved thread toasts once and is marked seen; a resolved one stays quiet', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      s.load.mockResolvedValueOnce(review(thread(false, 'a')));
      await boot();
      found(open);
      await vi.waitFor(() => expect(s.load).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(localStorage.getItem('prReviewCommentsSeen')).toContain('"a"'));
      expect(s.toast.offer).not.toHaveBeenCalled(); // the first look only records

      vi.setSystemTime(Date.now() + 61_000);
      s.load.mockResolvedValueOnce(review(thread(false, 'a', 'b'), thread(true, 'c')));
      found({ t1: [pr(9, 'open')] });
      await vi.waitFor(() => expect(s.toast.offer).toHaveBeenCalledTimes(1));
      expect(s.toast.offer).toHaveBeenCalledWith(
        '1 new review comment on PR #9',
        expect.objectContaining({ key: 'review-comments:t1' }),
      );
      expect(JSON.parse(localStorage.getItem('prReviewCommentsSeen')!).t1.ids).toEqual(['a', 'b']);
    } finally {
      vi.useRealTimers();
    }
  });

  // Race #235.
  it('two triggers while a look is in flight run one look', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let finish!: () => void;
      s.load.mockImplementationOnce(() => new Promise((r) => (finish = () => r(review()))));
      await boot();
      found(open);
      await vi.waitFor(() => expect(s.load).toHaveBeenCalledTimes(1));
      // Past the per-task interval, with the first look still in the air.
      vi.setSystemTime(Date.now() + 61_000);
      found({ t1: [pr(9, 'open')] });
      await new Promise((r) => setTimeout(r, 0));
      expect(s.load).toHaveBeenCalledTimes(1);
      finish();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the shared-folder warning', () => {
  it('fires once per run', async () => {
    const { useProjects } = await boot();
    const sharing = [task('a', { path: '/same' }), task('b', { path: '/same' })];
    useProjects.setState({ tasksByProject: { p1: sharing } });
    useProjects.setState({ tasksByProject: { p1: [...sharing] } });
    expect(s.toast.error).toHaveBeenCalledTimes(1);
    expect(s.toast.error).toHaveBeenCalledWith(
      'Multiple tasks share a directory',
      expect.objectContaining({ key: 'duplicate-task-dirs' }),
    );
  });
});

describe("what's new", () => {
  // Notes for 0.26.0 only; the running version is 0.26.0 unless a test says otherwise.
  const shown = async () => (await import('../whatsNew')).useWhatsNew.getState().shown;
  beforeEach(() => {
    s.notes.splice(0, Infinity, s.note);
    api['app:getVersion'] = vi.fn(() => Promise.resolve({ success: true, data: '0.26.0' }));
  });

  it('opens once per version, from the last version seen', async () => {
    const first = await boot({ lastSeenReleaseNotesVersion: '0.25.0' });
    await vi.waitFor(async () =>
      expect(await shown()).toEqual({ version: '0.26.0', notes: [s.note] }),
    );
    expect(first.useSettings.getState().lastSeenReleaseNotesVersion).toBe('0.26.0');
    stop!();
    // The next launch of the same version stays quiet.
    await boot({ lastSeenReleaseNotesVersion: '0.26.0' });
    await new Promise((r) => setTimeout(r, 0));
    expect(await shown()).toBeNull();
  });

  it('says which versions a jump past more than one release covers', async () => {
    s.notes.push({ ...s.note, version: '0.25.0' }, { ...s.note, version: '0.24.0' });
    await boot({ lastSeenReleaseNotesVersion: '0.24.0' });
    await vi.waitFor(async () =>
      expect((await shown())?.jump).toBe('0.24.0 → 0.26.0 · 2 releases'),
    );
  });

  it('stays shut when updates are muted, and records the version all the same', async () => {
    const { useSettings } = await boot({
      lastSeenReleaseNotesVersion: '0.25.0',
      updateNotificationsEnabled: 'false',
    });
    await vi.waitFor(() =>
      expect(useSettings.getState().lastSeenReleaseNotesVersion).toBe('0.26.0'),
    );
    expect(await shown()).toBeNull();
  });

  it('stays shut on a fresh install', async () => {
    const { useSettings } = await boot();
    await vi.waitFor(() =>
      expect(useSettings.getState().lastSeenReleaseNotesVersion).toBe('0.26.0'),
    );
    expect(await shown()).toBeNull();
  });

  it('stays shut for a newer version with no notes, and records it', async () => {
    api['app:getVersion'] = vi.fn(() => Promise.resolve({ success: true, data: '0.27.0' }));
    const { useSettings } = await boot({ lastSeenReleaseNotesVersion: '0.26.0' });
    await vi.waitFor(() =>
      expect(useSettings.getState().lastSeenReleaseNotesVersion).toBe('0.27.0'),
    );
    expect(await shown()).toBeNull();
  });
});

describe('billions', () => {
  it('a live step across a billion celebrates it; the first reading does not', async () => {
    const { useTokenStats } = await boot();
    const stats = (totalTokens: number) => ({ totalTokens, totalCostUsd: 0, taskCount: 0 });
    useTokenStats.setState({ global: stats(3_999_999_000) });
    useTokenStats.setState({ global: stats(4_000_001_000) });
    expect(s.toast.success).toHaveBeenCalledTimes(1);
  });
});

describe('held notices', () => {
  it('one toast per task, counting, and the bus is released at teardown', async () => {
    const { bus } = await boot();
    const notice = { taskId: 't1', projectId: 'p1', taskName: 'Alpha', text: 'hi' } as never;
    bus.emit('task:noticeHeld', notice);
    bus.emit('task:noticeHeld', notice);
    expect(s.toast.offer.mock.calls.map(([title]) => title)).toEqual([
      'Alpha sent 1 notice no one was watching for',
      'Alpha sent 2 notices no one was watching for',
    ]);
    stop!();
    stop = null;
    expect(bus.counts()).toEqual({});
  });
});
