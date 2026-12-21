import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, Task } from '@shared/types';
import type { PullRequestInfo, RelevantPr } from '@shared/pr';

// The projects store pulls in renderer-only modules; stub them as prStore.test does.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    failure: vi.fn(),
    offer: vi.fn(),
  },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

/* A project's forge connection saved or removed (`forgeConnectionChanged`,
 * which the connection form's save and remove call): the PR lists are
 * forgotten and asked again, its PRs' details and reviews only go stale. */

const {
  useProjects,
  ghLogin,
  adoConfigured,
  forgeConnectionChanged,
  checkForgeAgain,
  checkingForge,
  onCheckingForge,
} = await import('@renderer/state/projects');
const { branchPrs, taskRelevant, projectPrList, prDetails, prReviews, installPrForgeLists } =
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
let stopForgeLists: () => void;

/** Show t1's PRs and p1's list (as the header, the details and the tab do), each answering `code`. */
const REASON = {
  UNAUTHORIZED: 'reconnect',
  GH_SIGNED_OUT: 'gh-signed-out',
  GH_MISSING: 'gh-missing',
  AZ_SIGNED_OUT: 'az-signed-out',
  AZ_MISSING: 'az-missing',
} as const;

/** What main answers once the forge can be asked: PR 7 from t1's branch. */
function answerPrs() {
  api['pr:forCheckout'] = vi.fn(() =>
    Promise.resolve(ok({ prs: [pr as PullRequestInfo], linked: [] })),
  );
  api['pr:listProject'] = vi.fn(() => Promise.resolve(ok([listed])));
  api['prReview:relevant'] = vi.fn(() =>
    Promise.resolve(
      ok({
        relevant: { branch: 'feature', from: [listed], into: [], linked: [] },
        unreachable: null,
        mode: null,
      }),
    ),
  );
}

async function shownFailing(code: keyof typeof REASON | null) {
  const reason = code && REASON[code];
  api['pr:forCheckout'] = vi.fn(() =>
    Promise.resolve(code ? fail(code) : ok({ prs: [pr], linked: [] })),
  );
  api['pr:listProject'] = vi.fn(() => Promise.resolve(code ? fail(code) : ok([listed])));
  api['prReview:relevant'] = vi.fn(() =>
    Promise.resolve(
      ok(
        code
          ? { relevant: null, unreachable: reason, mode: null }
          : {
              relevant: { branch: 'feature', from: [listed], into: [], linked: [] },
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
  stopForgeLists = installPrForgeLists();
});
afterEach(() => {
  stopForgeLists();
  for (const u of unsubscribe) u();
  resetWindow();
});

describe('forgeConnectionChanged', () => {
  it('once connected, the PR views ask again and show the PRs', async () => {
    await shownFailing('UNAUTHORIZED');
    expect(branchPrs.get('t1').data?.unreachable).toBe('reconnect');
    expect(projectPrList.get('p1').data).toEqual({ unreachable: 'reconnect' });
    expect(taskRelevant.get('t1').data).toBeNull();
    answerPrs();
    forgeConnectionChanged('p1');
    await settle();
    expect(branchPrs.get('t1').data).toEqual({ current: [pr], all: [pr], linked: [] });
    expect(projectPrList.get('p1').data).toEqual([listed]);
    expect(taskRelevant.get('t1').data?.from).toEqual([listed]);
    // t2 is another project's: not asked again.
    expect(api['pr:forCheckout']).not.toHaveBeenCalledWith(
      expect.objectContaining({ cwd: '/wt/t2' }),
    );
  });

  it('once connected, a first ask that fails (a bad PAT, the network) no longer offers to connect', async () => {
    await shownFailing('UNAUTHORIZED');
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    api['pr:listProject'] = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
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
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(fail('UNAUTHORIZED')));
    api['pr:listProject'] = vi.fn(() => Promise.resolve(fail('UNAUTHORIZED')));
    api['prReview:relevant'] = vi.fn(() =>
      Promise.resolve(ok({ relevant: null, unreachable: 'reconnect', mode: null })),
    );
    forgeConnectionChanged('p1');
    await settle();
    expect(branchPrs.get('t1').data).toEqual({
      current: [],
      all: [],
      linked: [],
      unreachable: 'reconnect',
    });
    expect(projectPrList.get('p1').data).toEqual({ unreachable: 'reconnect' });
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
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce(ok(open))
      .mockReturnValueOnce(new Promise((r) => (land = r)));
    unsubscribe.push(prReviews.subscribe(target, () => {}));
    await settle();
    forgeConnectionChanged('p1');
    await settle();
    // Asked again, the review it showed staying meanwhile.
    expect(api['prReview:load']).toHaveBeenCalledTimes(2);
    expect(prReviews.get(target).data).toEqual(open);
    land(ok({ ...open, head: 'h2' }));
    await settle();
    expect(prReviews.get(target).data).toMatchObject({ head: 'h2', threads: [{ id: 'th1' }] });
  });
});

describe('checkForgeAgain', () => {
  it('reads a forge CLI signed out or missing as the offer, on every PR view', async () => {
    for (const code of ['GH_SIGNED_OUT', 'GH_MISSING', 'AZ_SIGNED_OUT', 'AZ_MISSING'] as const) {
      for (const r of [branchPrs, taskRelevant, projectPrList]) r.clear();
      await shownFailing(code);
      expect(branchPrs.get('t1').data?.unreachable).toBe(REASON[code]);
      expect(projectPrList.get('p1').data).toEqual({ unreachable: REASON[code] });
      for (const u of unsubscribe) u();
    }
    unsubscribe = [];
  });

  it('once signed in, asks gh afresh first, then the PR views show the PRs', async () => {
    await shownFailing('GH_SIGNED_OUT');
    ghLogin.set('app', false);
    let signedIn!: (v: unknown) => void;
    api['github:checkAvailable'] = vi.fn(() => new Promise((r) => (signedIn = r)));
    answerPrs();
    api['pr:forCheckout'].mockClear();
    const checked = checkForgeAgain('p1');
    await settle();
    // The PR lists wait for gh's answer, which main asks afresh.
    expect(api['pr:forCheckout']).not.toHaveBeenCalled();
    signedIn(ok(true));
    await checked;
    expect(ghLogin.get('app').data).toBe(true);
    expect(branchPrs.get('t1').data).toEqual({ current: [pr], all: [pr], linked: [] });
    expect(projectPrList.get('p1').data).toEqual([listed]);
    expect(taskRelevant.get('t1').data?.from).toEqual([listed]);
  });

  it('still signed out, keeps the offer throughout: it never goes while gh is asked', async () => {
    await shownFailing('GH_SIGNED_OUT');
    api['github:checkAvailable'] = vi.fn(() => Promise.resolve(ok(false)));
    api['pr:forCheckout'].mockClear();
    const seen: unknown[] = [];
    const watching = [
      branchPrs.watch((key, state) => key === 't1' && seen.push(state.data)),
      projectPrList.watch((_key, state) => seen.push(state.data)),
    ];
    await checkForgeAgain('p1');
    for (const stop of watching) stop();
    // Asked again (t1 only: t2 is another project's), and still signed out.
    expect(api['pr:forCheckout']).toHaveBeenCalledTimes(1);
    expect(seen).not.toContain(undefined);
    expect(branchPrs.get('t1').data?.unreachable).toBe('gh-signed-out');
    expect(projectPrList.get('p1').data).toEqual({ unreachable: 'gh-signed-out' });
  });

  it("signed in, a read that fails for another reason no longer says gh isn't signed in", async () => {
    await shownFailing('GH_SIGNED_OUT');
    api['github:checkAvailable'] = vi.fn(() => Promise.resolve(ok(true)));
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    api['pr:listProject'] = vi.fn(() => Promise.resolve(fail('UNKNOWN')));
    await checkForgeAgain('p1');
    await settle();
    expect(branchPrs.get('t1')).toMatchObject({ data: undefined, status: 'error' });
    expect(projectPrList.get('p1')).toMatchObject({ data: undefined, status: 'error' });
  });

  it('is one check per project, however many offers press it', async () => {
    await shownFailing('GH_SIGNED_OUT');
    api['github:checkAvailable'] = vi.fn(() => Promise.resolve(ok(false)));
    await Promise.all([checkForgeAgain('p1'), checkForgeAgain('p1')]);
    expect(api['github:checkAvailable']).toHaveBeenCalledTimes(1);
  });

  it('tells its watchers when the check starts and when it ends, once each', async () => {
    await shownFailing('GH_SIGNED_OUT');
    let answer!: (v: unknown) => void;
    api['github:checkAvailable'] = vi.fn(() => new Promise((r) => (answer = r)));
    const heard: boolean[] = [];
    const stop = onCheckingForge(() => heard.push(checkingForge('p1')));
    const checked = checkForgeAgain('p1');
    void checkForgeAgain('p1');
    expect(heard).toEqual([true]);
    answer(ok(false));
    await checked;
    await settle();
    stop();
    expect(heard).toEqual([true, false]);
  });

  it('keeps the offer when the poll asks meanwhile: a superseded ask is no failure', async () => {
    await shownFailing('GH_SIGNED_OUT');
    api['github:checkAvailable'] = vi.fn(() => Promise.resolve(ok(false)));
    let first!: (v: unknown) => void;
    api['pr:forCheckout'] = vi
      .fn()
      .mockReturnValueOnce(new Promise((r) => (first = r)))
      .mockResolvedValue(fail('GH_SIGNED_OUT'));
    const checked = checkForgeAgain('p1');
    await settle();
    // The 30 s poll, while the check's own ask is under way.
    await branchPrs.refresh('t1');
    const seen: unknown[] = [];
    const stop = branchPrs.watch((key, state) => key === 't1' && seen.push(state.data));
    first(fail('GH_SIGNED_OUT'));
    await checked;
    await settle();
    stop();
    expect(seen).not.toContain(undefined);
    expect(branchPrs.get('t1').data?.unreachable).toBe('gh-signed-out');
  });

  it('on an Azure DevOps remote, asks the Azure CLI afresh instead of gh, then the PR views', async () => {
    useProjects.setState({
      projects: [
        { ...proj('p1'), gitRemote: 'https://dev.azure.com/org/Proj/_git/repo' },
        proj('p2'),
      ],
    });
    await shownFailing('AZ_SIGNED_OUT');
    api['github:checkAvailable'] = vi.fn(() => Promise.resolve(ok(false)));
    api['ado:checkConfigured'] = vi.fn(() => Promise.resolve(ok(true)));
    answerPrs();
    await checkForgeAgain('p1');
    expect(api['ado:checkConfigured']).toHaveBeenCalledWith('p1', true);
    expect(api['github:checkAvailable']).not.toHaveBeenCalled();
    expect(adoConfigured.get('p1').data).toBe(true);
    expect(projectPrList.get('p1').data).toEqual([listed]);
  });

  it('asks nothing the project has not shown', async () => {
    api['github:checkAvailable'] = vi.fn(() => Promise.resolve(ok(true)));
    await checkForgeAgain('p1');
    expect(api['pr:forCheckout']).not.toHaveBeenCalled();
    expect(api['pr:listProject']).not.toHaveBeenCalled();
  });
});
