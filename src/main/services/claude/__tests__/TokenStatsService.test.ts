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
    getTask: (id: string) => ({ id, path: '/w', previousPath: null }),
    getTaskSessions: () => [{ sessionId: 's1', transcriptPath: null }],
    updateTaskTokenStats: m.update,
    listTasksNeedingBackfill: m.pending,
  },
}));
vi.mock('../taskTokenAggregator', () => ({ aggregateTokenStats: m.aggregate }));

import { tokenStatsService } from '../TokenStatsService';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => vi.resetAllMocks());

describe('tokenStatsService.recomputeForTask', () => {
  it('a Stop hook during a recompute runs one more, so the stats include its turn', async () => {
    const first = deferred<{ inputTokens: number }>();
    m.aggregate
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ inputTokens: 2 })
      .mockResolvedValue({ inputTokens: 3 });

    const running = tokenStatsService.recomputeForTask('t1');
    // Two more Stops while the first read is out: they fold into one rerun.
    void tokenStatsService.recomputeForTask('t1');
    void tokenStatsService.recomputeForTask('t1');
    first.resolve({ inputTokens: 1 });
    await running;

    expect(m.aggregate).toHaveBeenCalledTimes(2);
    expect(m.broadcast).toHaveBeenLastCalledWith('tokenStats:totals', {
      taskId: 't1',
      inputTokens: 2,
    });
  });
});

describe('the backfill at quit', () => {
  /** The package's own instances, fresh: a stop is for good. */
  async function load() {
    vi.resetModules();
    return import('../index');
  }

  it('disposeClaude waits for the task being read, and no later one is read or written', async () => {
    const { tokenStatsService, disposeClaude } = await load();
    const first = deferred<{ inputTokens: number }>();
    m.pending.mockReturnValue([{ id: 't1' }, { id: 't2' }]);
    m.aggregate.mockReturnValueOnce(first.promise).mockResolvedValue({ inputTokens: 2 });

    const backfill = tokenStatsService.backfillPending();
    let disposed = false;
    const disposing = Promise.resolve(disposeClaude()).then(() => (disposed = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(disposed).toBe(false);

    first.resolve({ inputTokens: 1 });
    await disposing;
    expect(m.update.mock.calls).toEqual([['t1', { inputTokens: 1 }]]);

    await backfill;
    expect(m.aggregate).toHaveBeenCalledTimes(1);
    expect(m.update).toHaveBeenCalledTimes(1);
  });

  it('a quit during boot leaves the backfill unstarted', async () => {
    const { tokenStatsService, disposeClaude } = await load();
    m.pending.mockReturnValue([{ id: 't1' }]);

    await disposeClaude();
    await tokenStatsService.backfillPending();

    expect(m.pending).not.toHaveBeenCalled();
    expect(m.aggregate).not.toHaveBeenCalled();
  });
});
