import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, PullRequestInfo, RelevantPr, Task } from '@shared/types';

// The projects store pulls in renderer-only modules; stub them as prStore.test does.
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

/* A project's forge connection saved or removed (`forgeConnectionChanged`,
 * which the connection form's save and remove call): the PR lists are
 * forgotten and asked again, its PRs' details and reviews only go stale. */

const { useProjects } = await import('@renderer/state/projects');
const { branchPrs, taskRelevant, projectPrList, prDetails, prReviews, forgeConnectionChanged } =
  await import('../prStore');
const proj = (id: string): Project =>
  ({ id, name: id, path: `/p/${id}`, isGitRepo: true, gitBranch: 'main' }) as Project;
const task = (id: string, projectId: string): Task =>
  ({ id, projectId, name: id, branch: 'feature', path: `/wt/${id}` }) as Task;
const pr = { number: 7, title: 'PR 7', url: 'u', state: 'open', provider: 'ado', current: true };
const listed = { number: 7, title: 'PR 7', updatedAt: 'T1' } as RelevantPr;
const ok = (data: unknown) => ({ success: true, data });
const fail = (code: string) => ({ success: false, error: code, code });
const settle = () => new Promise((r) => setTimeout(r, 0));

let api: ReturnType<typeof makeElectronApiMock>;
let unsubscribe: (() => void)[];

/** Show t1's PRs and p1's list (as the header, the details and the tab do), each answering `code`. */
async function shownFailing(code: 'NOT_CONFIGURED' | 'UNAUTHORIZED' | null) {
  const reason = code === 'NOT_CONFIGURED' ? 'not-configured' : 'reconnect';
  api.prForCheckout = vi.fn(() => Promise.resolve(code ? fail(code) : ok([pr])));
  api.prListProject = vi.fn(() => Promise.resolve(code ? fail(code) : ok([listed])));
  api.prReviewRelevant = vi.fn(() =>
    Promise.resolve(
      ok(
        code
          ? { relevant: null, unreachable: reason, mode: null }
          : {
              relevant: { branch: 'feature', from: [listed], into: [] },
              unreachable: null,
              mode: null,
            },
      ),
    ),
  );
  unsubscribe = [
    branchPrs.subscribe('t1', () => {}),
    branchPrs.subscribe('t2', () => {}),
    taskRelevant.subscribe('t1', () => {}),
    projectPrList.subscribe('p1', () => {}),
  ];
  await settle();
}

beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
  useProjects.setState({
    projects: [proj('p1'), proj('p2')],
    tasksByProject: { p1: [task('t1', 'p1')], p2: [task('t2', 'p2')] },
  });
  for (const r of [branchPrs, taskRelevant, projectPrList, prDetails, prReviews]) r.clear();
});
afterEach(() => {
  for (const u of unsubscribe) u();
  resetWindow();
});

describe('forgeConnectionChanged', () => {
  it('once connected, the PR views ask again and show the PRs', async () => {
    await shownFailing('NOT_CONFIGURED');
    expect(branchPrs.get('t1').data?.unreachable).toBe('not-configured');
    expect(projectPrList.get('p1').data).toEqual({ unreachable: 'not-configured' });
    expect(taskRelevant.get('t1').data).toBeNull();
    api.prForCheckout = vi.fn(() => Promise.resolve(ok([pr as PullRequestInfo])));
    api.prListProject = vi.fn(() => Promise.resolve(ok([listed])));
    api.prReviewRelevant = vi.fn(() =>
      Promise.resolve(
        ok({
          relevant: { branch: 'feature', from: [listed], into: [] },
          unreachable: null,
          mode: null,
        }),
      ),
    );
    forgeConnectionChanged('p1');
    await settle();
    expect(branchPrs.get('t1').data).toEqual({ current: [pr], all: [pr] });
    expect(projectPrList.get('p1').data).toEqual([listed]);
    expect(taskRelevant.get('t1').data?.from).toEqual([listed]);
    // t2 is another project's: not asked again.
    expect(api.prForCheckout).not.toHaveBeenCalledWith(expect.objectContaining({ cwd: '/wt/t2' }));
  });

  it('once connected, a first ask that fails (a bad PAT, the network) no longer offers to connect', async () => {
    await shownFailing('NOT_CONFIGURED');
    api.prForCheckout = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    api.prListProject = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    forgeConnectionChanged('p1');
    await settle();
    expect(branchPrs.get('t1')).toMatchObject({ data: undefined, status: 'error' });
    expect(projectPrList.get('p1')).toMatchObject({ data: undefined, status: 'error' });
  });

  it("once removed, the PR views say there is none, and the project's PR details and reviews go stale", async () => {
    await shownFailing(null);
    expect(branchPrs.get('t1').data?.current).toEqual([pr]);
    prDetails.set({ projectId: 'p1', number: 7 }, { title: 'seven' } as never);
    prDetails.set({ projectId: 'p2', number: 7 }, { title: 'other' } as never);
    prReviews.set({ projectId: 'p1', cwd: '/wt/t1', number: 7 }, { title: 'seven' } as never);
    api.prForCheckout = vi.fn(() => Promise.resolve(fail('NOT_CONFIGURED')));
    api.prListProject = vi.fn(() => Promise.resolve(fail('NOT_CONFIGURED')));
    api.prReviewRelevant = vi.fn(() =>
      Promise.resolve(ok({ relevant: null, unreachable: 'not-configured', mode: null })),
    );
    forgeConnectionChanged('p1');
    await settle();
    expect(branchPrs.get('t1').data).toEqual({
      current: [],
      all: [],
      unreachable: 'not-configured',
    });
    expect(projectPrList.get('p1').data).toEqual({ unreachable: 'not-configured' });
    expect(taskRelevant.get('t1').data).toBeNull();
    expect(prDetails.get({ projectId: 'p1', number: 7 })).toMatchObject({
      data: { title: 'seven' },
      stale: true,
    });
    expect(prDetails.get({ projectId: 'p2', number: 7 })).toMatchObject({ stale: false });
    expect(prReviews.get({ projectId: 'p1', cwd: '/wt/t1', number: 7 })).toMatchObject({
      data: { title: 'seven' },
      stale: true,
    });
  });

  it('an open review keeps its threads and heads through a reconnect, until the new one lands', async () => {
    await shownFailing(null);
    const target = { projectId: 'p1', cwd: '/wt/t1', number: 7 };
    const open = { number: 7, head: 'h1', threads: [{ id: 'th1' }] };
    let land!: (v: unknown) => void;
    api.prReviewLoad = vi
      .fn()
      .mockResolvedValueOnce(ok(open))
      .mockReturnValueOnce(new Promise((r) => (land = r)));
    unsubscribe.push(prReviews.subscribe(target, () => {}));
    await settle();
    forgeConnectionChanged('p1');
    await settle();
    // Asked again, the review it showed staying meanwhile.
    expect(api.prReviewLoad).toHaveBeenCalledTimes(2);
    expect(prReviews.get(target).data).toEqual(open);
    land(ok({ ...open, head: 'h2' }));
    await settle();
    expect(prReviews.get(target).data).toMatchObject({ head: 'h2', threads: [{ id: 'th1' }] });
  });
});
