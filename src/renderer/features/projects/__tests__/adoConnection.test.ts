import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { AzureDevOpsConfig, Project, PullRequestInfo, RelevantPr, Task } from '@shared/types';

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

/* Saving or removing a project's Azure DevOps connection, through the
 * connection form's own calls: what Dash asked the project's forge is
 * forgotten and the PR views ask again. */

const { useProjects } = await import('@renderer/state/projects');
const { saveAdoConfig, removeAdoConfig } = await import('../vcs/ado/adoConfig');
const { branchPrs, taskRelevant, projectPrList, prDetails, prReviews } =
  await import('@renderer/features/review');

const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/a',
  project: 'pa',
  pat: 'x',
};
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
  api = makeElectronApiMock({
    adoSaveConfig: vi.fn(() => Promise.resolve({ success: true })),
    adoRemoveConfig: vi.fn(() => Promise.resolve({ success: true })),
  } as never);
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

describe('a project’s Azure DevOps connection', () => {
  it('once saved, the PR views ask again and show the PRs', async () => {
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
    await saveAdoConfig('p1', A);
    await settle();
    expect(branchPrs.get('t1').data).toEqual({ current: [pr], all: [pr] });
    expect(projectPrList.get('p1').data).toEqual([listed]);
    expect(taskRelevant.get('t1').data?.from).toEqual([listed]);
    // t2 is another project's: not asked again.
    expect(api.prForCheckout).not.toHaveBeenCalledWith(expect.objectContaining({ cwd: '/wt/t2' }));
  });

  it('once saved, a first ask that fails (a bad PAT, the network) no longer offers to connect', async () => {
    await shownFailing('NOT_CONFIGURED');
    api.prForCheckout = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    api.prListProject = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    await saveAdoConfig('p1', A);
    await settle();
    expect(branchPrs.get('t1')).toMatchObject({ data: undefined, status: 'error' });
    expect(projectPrList.get('p1')).toMatchObject({ data: undefined, status: 'error' });
  });

  it("once removed, the PR views say there is none, and forget the project's PR details and reviews", async () => {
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
    await removeAdoConfig('p1');
    await settle();
    expect(branchPrs.get('t1').data).toEqual({
      current: [],
      all: [],
      unreachable: 'not-configured',
    });
    expect(projectPrList.get('p1').data).toEqual({ unreachable: 'not-configured' });
    expect(taskRelevant.get('t1').data).toBeNull();
    expect(prDetails.get({ projectId: 'p1', number: 7 }).data).toBeUndefined();
    expect(prDetails.get({ projectId: 'p2', number: 7 }).data).toEqual({ title: 'other' });
    expect(prReviews.get({ projectId: 'p1', cwd: '/wt/t1', number: 7 }).data).toBeUndefined();
  });
});
