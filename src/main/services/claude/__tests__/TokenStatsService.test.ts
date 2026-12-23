import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  aggregate: vi.fn(),
  broadcast: vi.fn(),
  update: vi.fn(),
  pending: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-token-stats-test', getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
}));

vi.mock('@main/utils/broadcast', () => ({ broadcast: m.broadcast }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTask: (id: string) => ({
      id,
      path: '/w',
      previousPath: null,
      totalTokens: 0,
      totalCostUsd: 0,
    }),
    getTaskSessions: () => [{ sessionId: 's1', transcriptPath: null }],
    updateTaskTokenStats: m.update,
    listTokenStatsReads: m.pending,
  },
}));
vi.mock('../taskTokenAggregator', () => ({ aggregateTokenStats: m.aggregate }));

import '../index';
import { tokenStatsService } from '../TokenStatsService';
import type { TaskTokenRead } from '../taskTokenAggregator';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => vi.resetAllMocks());

describe('tokenStatsService.recomputeForTask', () => {
  it('a Stop hook during a recompute runs one more, so the stats include its turn', async () => {
    const first = deferred<TaskTokenRead>();
    m.aggregate
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ totalTokens: 2, totalCostUsd: 2, complete: true })
      .mockResolvedValue({ totalTokens: 3, totalCostUsd: 3, complete: true });

    const running = tokenStatsService.recomputeForTask('t1');
    // Two more Stops while the first read is out: they fold into one rerun.
    void tokenStatsService.recomputeForTask('t1');
    void tokenStatsService.recomputeForTask('t1');
    first.resolve({ totalTokens: 1, totalCostUsd: 1, complete: true });
    await running;

    expect(m.aggregate).toHaveBeenCalledTimes(2);
    expect(m.broadcast).toHaveBeenLastCalledWith('tokenStats:totals', {
      taskId: 't1',
      totalTokens: 2,
      totalCostUsd: 2,
    });
  });
});

describe('after disposeClaude (quit)', () => {
  /** The package's own instances, fresh: a stop is for good. */
  async function load() {
    vi.resetModules();
    return import('../index');
  }

  it('the task being read is not written, and the next pending one is never read', async () => {
    const { tokenStatsService, disposeClaude } = await load();
    const first = deferred<TaskTokenRead>();
    m.pending.mockReturnValue([
      { id: 't1', tokensBackfilledAt: null },
      { id: 't2', tokensBackfilledAt: null },
    ]);
    m.aggregate
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ totalTokens: 2, totalCostUsd: 2, complete: true });

    const backfill = tokenStatsService.backfillPending();
    disposeClaude();
    first.resolve({ totalTokens: 1, totalCostUsd: 1, complete: true });
    await backfill;

    expect(m.aggregate).toHaveBeenCalledTimes(1);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('a turn that ended during a read gets no rerun', async () => {
    const { tokenStatsService, disposeClaude } = await load();
    const first = deferred<TaskTokenRead>();
    m.aggregate
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ totalTokens: 2, totalCostUsd: 2, complete: true });

    const running = tokenStatsService.recomputeForTask('t1');
    void tokenStatsService.recomputeForTask('t1');
    disposeClaude();
    first.resolve({ totalTokens: 1, totalCostUsd: 1, complete: true });
    await running;

    expect(m.aggregate).toHaveBeenCalledTimes(1);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('a quit during boot leaves the backfill unstarted', async () => {
    const { tokenStatsService, disposeClaude } = await load();
    m.pending.mockReturnValue([{ id: 't1', tokensBackfilledAt: null }]);

    disposeClaude();
    await tokenStatsService.backfillPending();

    expect(m.pending).not.toHaveBeenCalled();
    expect(m.aggregate).not.toHaveBeenCalled();
  });
});
