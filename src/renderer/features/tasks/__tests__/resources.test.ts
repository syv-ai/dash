import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PullRequest } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { nextOpening, openingPr, remoteBranch } from '../resources';

const exists = new Map<string, boolean>();
let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  exists.clear();
  remoteBranch.clear();
  openingPr.clear();
  api = makeElectronApiMock({
    gitRemoteBranchExists: vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve({ success: true, data: exists.get(cwd) ?? false }),
    ),
    prPrepareBranch: vi.fn(({ number }: { number: number }) =>
      Promise.resolve({ success: true, data: { branch: `pr/${number}`, checkedOut: false } }),
    ),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});

describe('remoteBranch', () => {
  const A = { cwd: '/wt/a', branch: 'a' };
  const B = { cwd: '/wt/b', branch: 'b' };

  it('remote-branch state resets when the task changes', async () => {
    exists.set(A.cwd, true);
    await remoteBranch.ensure(A);
    expect(remoteBranch.get(A).data).toBe(true);
    const loading = remoteBranch.ensure(B);
    expect(remoteBranch.get(B).data).toBeUndefined();
    await loading;
    expect(remoteBranch.get(B).data).toBe(false);
  });
});

describe('openingPr', () => {
  const pr = { number: 7, headRefName: 'feat' } as PullRequest;
  const pick = (opening: number) => ({ projectId: 'p', cwd: '/repo', pr, opening });

  it('an opening prepares its PR once, however often it subscribes', async () => {
    const opening = nextOpening();
    const off = openingPr.subscribe(pick(opening), () => {});
    off();
    openingPr.subscribe(pick(opening), () => {});
    await openingPr.ensure(pick(opening));
    expect(api.prPrepareBranch).toHaveBeenCalledTimes(1);
  });

  it('the next opening prepares it again', async () => {
    await openingPr.ensure(pick(nextOpening()));
    await openingPr.ensure(pick(nextOpening()));
    expect(api.prPrepareBranch).toHaveBeenCalledTimes(2);
  });
});
