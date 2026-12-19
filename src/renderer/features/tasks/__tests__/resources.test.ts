import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { remoteBranch } from '../resources';

const exists = new Map<string, boolean>();

beforeEach(() => {
  exists.clear();
  remoteBranch.clear();
  const api = makeElectronApiMock({
    'git:remoteBranchExists': vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve({ success: true, data: exists.get(cwd) ?? false }),
    ),
  });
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
