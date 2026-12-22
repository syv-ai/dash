import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import type { TokenStatsRollup } from '@shared/tokenStats';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
// Transforms the graph at collection, which no test's timeout bounds.
import '@renderer/features/usage';

/* Main's global token sum: when it is read, and which read wins. */

const rollup = (totalTokens: number): TokenStatsRollup => ({
  totalTokens,
  totalCostUsd: 0,
  taskCount: 1,
});

let api: ReturnType<typeof makeElectronApiMock>;
let stop: () => void = () => {};

async function boot() {
  vi.resetModules();
  const platform = await import('@renderer/platform');
  const { tokenStatsModule, useTokenStats } = await import('@renderer/features/usage');
  const { useProjects } = await import('@renderer/state/projects');
  stop = platform.runInit(tokenStatsModule.init);
  return { bus: platform.bus, useTokenStats, useProjects };
}

beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => {
  stop();
  resetWindow();
});

describe('tokenStatsModule', () => {
  it('reads the sum now, on each project list change and each recompute, only', async () => {
    api['tokenStats:getGlobal'].mockResolvedValue({ success: true, data: rollup(100) });
    const { bus, useTokenStats, useProjects } = await boot();
    expect(api['tokenStats:getGlobal']).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(useTokenStats.getState().global).toEqual(rollup(100)));

    useProjects.setState({ projects: [{ id: 'p1' } as Project] });
    expect(api['tokenStats:getGlobal']).toHaveBeenCalledTimes(2);
    useProjects.setState({ activeTaskId: 't1' });
    expect(api['tokenStats:getGlobal']).toHaveBeenCalledTimes(2);
    bus.emit('tokenStats:totals', { taskId: 't1', totalTokens: 1, totalCostUsd: 0 });
    expect(api['tokenStats:getGlobal']).toHaveBeenCalledTimes(3);

    stop();
    stop = () => {};
    useProjects.setState({ projects: [] });
    expect(api['tokenStats:getGlobal']).toHaveBeenCalledTimes(3);
  });

  it('keeps the latest read when an older one lands after it', async () => {
    const answers: Array<(total: number) => void> = [];
    api['tokenStats:getGlobal'].mockImplementation(
      () =>
        new Promise((resolve) =>
          answers.push((total) => resolve({ success: true, data: rollup(total) })),
        ),
    );
    const { bus, useTokenStats } = await boot();
    bus.emit('tokenStats:totals', { taskId: 't1', totalTokens: 1, totalCostUsd: 0 });
    answers[1]!(200);
    await vi.waitFor(() => expect(useTokenStats.getState().global).toEqual(rollup(200)));
    answers[0]!(100);
    await Promise.resolve();
    await Promise.resolve();
    expect(useTokenStats.getState().global).toEqual(rollup(200));
  });
});
