import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PullRequest } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { startPrPick, usePrPick } from '../prPick';

interface Held {
  number: number;
  resolve: (resp: unknown) => void;
}

let held: Held[];

beforeEach(() => {
  held = [];
  usePrPick.setState({ pick: null });
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({
      prPrepareBranch: vi.fn(
        ({ number }: { number: number }) =>
          new Promise((resolve) => held.push({ number, resolve })),
      ),
    }),
  });
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const pr = (number: number) => ({ number, headRefName: `feat-${number}` }) as PullRequest;
const from = (number: number) => ({ projectId: 'p', cwd: '/repo', pr: pr(number) });

describe('startPrPick', () => {
  it('opening from a PR prepares its head and holds the branch', async () => {
    startPrPick(from(7));
    expect(usePrPick.getState().pick?.status).toBe('preparing');
    held[0]!.resolve({ success: true, data: { branch: 'pr/7', checkedOut: false } });
    await settled();
    expect(usePrPick.getState().pick).toMatchObject({
      status: 'ready',
      prepared: { branch: 'pr/7', checkedOut: false },
    });
  });

  it('a failure is held with its message', async () => {
    startPrPick(from(7));
    held[0]!.resolve({ success: false, error: 'no such ref' });
    await settled();
    expect(usePrPick.getState().pick).toMatchObject({ status: 'error', error: 'no such ref' });
  });

  it("a later opening drops the earlier one's result", async () => {
    startPrPick(from(7));
    startPrPick(from(8));
    held[0]!.resolve({ success: true, data: { branch: 'pr/7', checkedOut: false } });
    await settled();
    expect(usePrPick.getState().pick).toMatchObject({ pr: { number: 8 }, status: 'preparing' });
  });

  it('an opening without a PR clears the pick', () => {
    startPrPick(from(7));
    startPrPick(null);
    expect(usePrPick.getState().pick).toBeNull();
  });
});
