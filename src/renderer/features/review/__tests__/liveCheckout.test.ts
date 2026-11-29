/*
 * The review checkout, derived in the store (#141): the right side is live
 * at the PR's head with a clean tree, stays live through the person's own
 * unsaved edits there, and is forgotten once review mode ends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { GitStatus, PrReview, Project, Task } from '@shared/types';

vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeByPrefix: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));

const ok = (data: unknown) => Promise.resolve({ success: true, data });
const task = { id: 't1', projectId: 'p1', name: 't1', branch: 'feature', path: '/wt/t1' } as Task;
const project = { id: 'p1', name: 'p1', path: '/p', isGitRepo: true } as Project;
const PR = { provider: 'github' as const, number: 4 };
const review = { provider: 'github', number: 4, base: 'b', head: 'h1', headRef: 'feature' };
const status = (over: Partial<GitStatus> = {}): GitStatus =>
  ({ branch: 'feature', headSha: 'h1', files: [], ...over }) as GitStatus;

let api: ReturnType<typeof makeElectronApiMock>;
let stop: (() => void) | null = null;
const dirty = { under: new Set<string>(), listeners: new Set<() => void>() };
const edit = (dir: string, on: boolean) => {
  if (on) dirty.under.add(dir);
  else dirty.under.delete(dir);
  for (const l of dirty.listeners) l();
};

async function start() {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  useProjects.setState({
    projects: [project],
    tasksByProject: { p1: [task] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  const { useGit } = await import('@renderer/features/git');
  useGit.setState({ gitStatus: status(), gitStatusCwd: '/wt/t1' });
  const { prReviews, prCheckouts } = await import('../prStore');
  const { useReviewModes } = await import('../reviewMode');
  const { installLiveCheckout, useLiveCheckout } = await import('../liveCheckout');
  stop = installLiveCheckout({
    anyUnder: (d) => dirty.under.has(d),
    subscribe: (l) => {
      dirty.listeners.add(l);
      return () => void dirty.listeners.delete(l);
    },
  });
  const enter = async () => {
    useReviewModes.getState().setMode('t1', PR);
    prReviews.set({ projectId: 'p1', cwd: '/wt/t1', number: 4 }, review as unknown as PrReview);
    // The checkout measured against the head.
    const measured = { cwd: '/wt/t1', head: 'h1', headSha: 'h1' };
    await vi.waitFor(() => expect(prCheckouts.get(measured).data).toBeDefined());
  };
  const live = () => useLiveCheckout.getState().checkout.live;
  return { useGit, useReviewModes, useLiveCheckout, enter, live };
}

beforeEach(() => {
  api = makeElectronApiMock();
  api.prReviewSetMode = vi.fn(() => ok(undefined)) as unknown as typeof api.prReviewSetMode;
  api.prReviewCheckout = vi.fn(() =>
    ok({ atHead: true, ahead: 0, behind: 0 }),
  ) as unknown as typeof api.prReviewCheckout;
  installWindow(api);
  dirty.under.clear();
  dirty.listeners.clear();
});
afterEach(() => {
  stop?.();
  stop = null;
  resetWindow();
});

describe('the review checkout, derived in the store', () => {
  it('is live at the PR head with a clean tree, and not out of review mode', async () => {
    const { enter, live, useLiveCheckout } = await start();
    expect(live()).toBe(false);
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    expect(useLiveCheckout.getState()).toMatchObject({
      taskId: 't1',
      checkout: { differences: [] },
    });
  });

  it('an unsaved edit keeps it live where it was live, and tells the difference', async () => {
    const { enter, live, useLiveCheckout } = await start();
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    edit('/wt/t1', true);
    expect(live()).toBe(true);
    expect(useLiveCheckout.getState().checkout.differences).toEqual(['uncommitted changes']);
  });

  it('a dirty tree starts read-only (D124)', async () => {
    const { enter, live, useGit } = await start();
    useGit.setState({ gitStatus: status({ files: [{ path: 'a' }] as GitStatus['files'] }) });
    await enter();
    expect(live()).toBe(false);
  });

  it('leaving review mode forgets the live head: entering again with edits starts read-only', async () => {
    const { enter, live, useReviewModes } = await start();
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    useReviewModes.getState().setMode('t1', null);
    expect(live()).toBe(false);
    edit('/wt/t1', true);
    await enter();
    expect(live()).toBe(false);
  });
});
