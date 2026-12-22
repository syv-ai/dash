/*
 * The review checkout, derived in the store (#141): the right side is live
 * at the PR's head with a clean tree, stays live through the person's own
 * unsaved edits there, and is forgotten once review mode ends.
 */
import { trimEnd } from '@shared/trimChars';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { GitStatus } from '@shared/git';
import type { PrReview } from '@shared/pr';
import type { Project, Task } from '@shared/types';
// Transforms the graph at collection, which no test's timeout bounds.
import '../liveCheckout';

vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));

const ok = (data: unknown) => Promise.resolve({ success: true, data });
const taskAt = (id: string, path: string) =>
  ({ id, projectId: 'p1', name: id, branch: 'feature', path, archivedAt: null }) as Task;
const task = taskAt('t1', '/wt/t1');
const other = taskAt('t2', '/wt/t2');
const project = { id: 'p1', name: 'p1', path: '/p', isGitRepo: true } as Project;
const PR = { provider: 'github' as const, number: 4 };
const review = { provider: 'github', number: 4, base: 'b', head: 'h1', headRef: 'feature' };
const status = (over: Partial<GitStatus> = {}): GitStatus =>
  ({ branch: 'feature', headSha: 'h1', files: [], ...over }) as GitStatus;

let api: ReturnType<typeof makeElectronApiMock>;
let stop: (() => void) | null = null;
// The editor's unsaved files by uri (file://<abs>), without Monaco.
const dirty = { uris: new Set<string>(), listeners: new Set<() => void>() };
const edit = (file: string, on: boolean) => {
  if (on) dirty.uris.add(`file://${file}`);
  else dirty.uris.delete(`file://${file}`);
  for (const l of dirty.listeners) l();
};
/** A measure the test lands itself (`land`), for the next checkout asked. */
const pendingMeasure = () => {
  let land = () => {};
  api['prReview:checkout'] = vi.fn(
    () =>
      new Promise((ok) => {
        land = () => ok({ success: true, data: { atHead: true, ahead: 0, behind: 0 } });
      }),
  ) as unknown as (typeof api)['prReview:checkout'];
  return () => land();
};

async function start() {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  useProjects.setState({
    projects: [project],
    tasksByProject: { p1: [task, other] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  const { gitStatus, useGit } = await import('@renderer/features/git');
  gitStatus.set('/wt/t1', status());
  const { prReviews, prCheckouts } = await import('../prStore');
  const { useReviewModes } = await import('../reviewMode');
  const { installLiveCheckout, useLiveCheckout } = await import('../liveCheckout');
  stop = installLiveCheckout({
    any: (where) => [...dirty.uris].some(where),
    pathIn: (dir, uri) => {
      const prefix = `file://${trimEnd(dir, '/')}/`;
      return uri.startsWith(prefix) ? uri.slice(prefix.length) : null;
    },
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
  /** Open `id`, its own status in (`headSha`: where its HEAD is). */
  const open = (id: string, headSha = 'h1') => {
    // As the git module does on a switch: what was held of the task opened goes stale.
    gitStatus.invalidate(`/wt/${id}`);
    useProjects.setState({ activeTaskId: id });
    gitStatus.set(`/wt/${id}`, status({ headSha }));
  };
  const setTasks = (...tasks: Task[]) => useProjects.setState({ tasksByProject: { p1: tasks } });
  return { gitStatus, useGit, useReviewModes, useLiveCheckout, enter, live, open, setTasks };
}

beforeEach(() => {
  api = makeElectronApiMock();
  api['prReview:setMode'] = vi.fn(() =>
    ok(undefined),
  ) as unknown as (typeof api)['prReview:setMode'];
  api['prReview:checkout'] = vi.fn(() =>
    ok({ atHead: true, ahead: 0, behind: 0 }),
  ) as unknown as (typeof api)['prReview:checkout'];
  installWindow(api);
  dirty.uris.clear();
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
    edit('/wt/t1/a.ts', true);
    expect(live()).toBe(true);
    expect(useLiveCheckout.getState().checkout.differences).toEqual(['uncommitted changes']);
  });

  it('a dirty tree starts read-only', async () => {
    const { enter, live, gitStatus } = await start();
    gitStatus.set('/wt/t1', status({ files: [{ path: 'a' }] as GitStatus['files'] }));
    await enter();
    expect(live()).toBe(false);
  });

  it('leaving review mode forgets the live head: entering again with edits starts read-only', async () => {
    const { enter, live, useReviewModes } = await start();
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    useReviewModes.getState().setMode('t1', null);
    expect(live()).toBe(false);
    edit('/wt/t1/a.ts', true);
    await enter();
    expect(live()).toBe(false);
  });

  it('the live head is kept per task across switches: edits made there keep it live', async () => {
    const { enter, live, open } = await start();
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    edit('/wt/t1/a.ts', true);
    open('t2');
    expect(live()).toBe(false);
    open('t1');
    await vi.waitFor(() => expect(live()).toBe(true));
  });

  it('switching back shows not-live until the checkout is measured again', async () => {
    const { enter, live, open } = await start();
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    open('t2');
    // HEAD moved while away: the measure from before is no measure of it.
    const land = pendingMeasure();
    open('t1', 'h2');
    expect(live()).toBe(false);
    land();
    await vi.waitFor(() => expect(live()).toBe(true));
  });

  it('HEAD moving measures the checkout again; the last measure stands until then', async () => {
    const { enter, live, gitStatus } = await start();
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    const land = pendingMeasure();
    gitStatus.set('/wt/t1', status({ headSha: 'h2' }));
    expect(api['prReview:checkout']).toHaveBeenCalledWith({ cwd: '/wt/t1', head: 'h1' });
    expect(live()).toBe(true);
    land();
    await vi.waitFor(() => expect(api['prReview:checkout']).toHaveBeenCalledTimes(1));
    expect(live()).toBe(true);
  });

  it("a main-checkout task's edits leave out the worktrees under it", async () => {
    const { enter, live, setTasks, useLiveCheckout } = await start();
    // t1 is the main checkout; t2's worktree sits inside it.
    setTasks(task, taskAt('t2', '/wt/t1/.claude/worktrees/t2'));
    edit('/wt/t1/.claude/worktrees/t2/b.ts', true);
    await enter();
    await vi.waitFor(() => expect(live()).toBe(true));
    expect(useLiveCheckout.getState().checkout.differences).toEqual([]);
    edit('/wt/t1/b.ts', true);
    expect(useLiveCheckout.getState().checkout.differences).toEqual(['uncommitted changes']);
  });
});
