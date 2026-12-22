import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, Task } from '@shared/types';
import type { PullRequestInfo } from '@shared/pr';
// Transforms the graph at collection, which no test's timeout bounds.
import '../prOutcomeTelemetry';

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
const track = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform/telemetry', async (original) => ({
  ...(await original<object>()),
  track,
}));

const pr = (number: number, state: PullRequestInfo['state'] = 'open'): PullRequestInfo => ({
  number,
  title: `PR ${number}`,
  url: `u${number}`,
  state,
  provider: 'github',
  current: true,
});
const ok = (data: unknown) => ({ success: true, data });

/** The telemetry installed over a fresh PR cache, with task `t1` of project `p1`. */
async function start() {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  useProjects.setState({
    projects: [{ id: 'p1', path: '/p', isGitRepo: true } as Project],
    tasksByProject: { p1: [{ id: 't1', projectId: 'p1', branch: 'feature', path: '/wt' } as Task] },
  });
  const { branchPrs } = await import('../prStore');
  const { installPrOutcomeTelemetry } = await import('../prOutcomeTelemetry');
  return { branchPrs, stop: installPrOutcomeTelemetry() };
}

let api: ReturnType<typeof makeElectronApiMock>;
let storage: ReturnType<typeof installWindow>;
beforeEach(() => {
  track.mockClear();
  api = makeElectronApiMock();
  api['git:currentBranch'] = vi.fn(() => Promise.resolve(ok('feature')));
  storage = installWindow(api);
});
afterEach(() => resetWindow());

describe('PR outcome telemetry, from the PR cache', () => {
  it("says nothing of a branch's first lookup, then a PR new to it was opened and one now merged was merged", async () => {
    api['pr:forCheckout'] = vi
      .fn()
      .mockResolvedValueOnce(ok({ prs: [pr(1)], linked: [] }))
      .mockResolvedValueOnce(ok({ prs: [pr(2), pr(1)], linked: [] }))
      .mockResolvedValue(ok({ prs: [pr(2, 'merged'), pr(1)], linked: [] }));
    const { branchPrs, stop } = await start();
    await branchPrs.refresh('t1');
    expect(track).not.toHaveBeenCalled();
    await branchPrs.refresh('t1');
    expect(track.mock.calls).toEqual([['pr_opened', { provider: 'github' }]]);
    await branchPrs.refresh('t1');
    expect(track.mock.calls.at(-1)).toEqual(['branch_merged', { provider: 'github' }]);
    stop();
  });

  it('a lookup that finds the same PRs says nothing, and nothing is said once stopped', async () => {
    api['pr:forCheckout'] = vi
      .fn()
      .mockResolvedValueOnce(ok({ prs: [pr(1)], linked: [] }))
      .mockResolvedValueOnce(ok({ prs: [pr(1)], linked: [] }))
      .mockResolvedValue(ok({ prs: [pr(2), pr(1)], linked: [] }));
    const { branchPrs, stop } = await start();
    await branchPrs.refresh('t1');
    await branchPrs.refresh('t1');
    stop();
    await branchPrs.refresh('t1');
    expect(track).not.toHaveBeenCalled();
  });

  it('what it saw is kept across launches', async () => {
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(ok({ prs: [pr(1)], linked: [] })));
    const first = await start();
    await first.branchPrs.refresh('t1');
    first.stop();
    // The next launch: the branch is known, so a new PR counts as opened.
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(ok({ prs: [pr(2), pr(1)], linked: [] })));
    const second = await start();
    await second.branchPrs.refresh('t1');
    expect(track.mock.calls).toEqual([['pr_opened', { provider: 'github' }]]);
    second.stop();
  });

  it('reads what an earlier build stored under prOutcomesSeen', async () => {
    storage.setItem('prOutcomesSeen', JSON.stringify({ 't1@feature': { 1: 'open' } }));
    api['pr:forCheckout'] = vi.fn(() => Promise.resolve(ok({ prs: [pr(2), pr(1)], linked: [] })));
    const { branchPrs, stop } = await start();
    await branchPrs.refresh('t1');
    expect(track.mock.calls).toEqual([['pr_opened', { provider: 'github' }]]);
    stop();
  });
});
