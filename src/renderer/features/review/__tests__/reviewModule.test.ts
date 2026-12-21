import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { bus, runInit } from '@renderer/platform';
import { reviewModule } from '../module';
import { branchPrs, taskRelevant } from '../prStore';

let stop: (() => void) | null = null;

beforeEach(() => {
  // The PR poller it starts listens for the window's focus.
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('reviewModule', () => {
  it("asks a task's PRs again when its linked PRs change", () => {
    const prs = vi.spyOn(branchPrs, 'invalidate');
    const relevant = vi.spyOn(taskRelevant, 'invalidate');
    stop = runInit(reviewModule.init);
    bus.emit('pr:linkedChanged', { taskId: 't1' });
    expect(prs).toHaveBeenCalledWith('t1');
    expect(relevant).toHaveBeenCalledWith('t1');
  });
});
