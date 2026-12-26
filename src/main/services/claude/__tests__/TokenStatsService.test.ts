import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  aggregate: vi.fn(),
  broadcast: vi.fn(),
  record: vi.fn(),
  pending: vi.fn(),
  /** The session the task's conversation began as a copy of. */
  forkedFrom: vi.fn((): string | null => null),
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
    recordTokenRead: m.record,
    listTokenStatsReads: m.pending,
    getForkedFrom: m.forkedFrom,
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

/** A read that found `n` tokens, and as many dollars, in the task's session. */
const readOf = (n: number): TaskTokenRead => ({
  sessions: new Map([['s1', { totalTokens: n, totalCostUsd: n, whole: true }]]),
  complete: true,
});

beforeEach(() => {
  vi.resetAllMocks();
  m.forkedFrom.mockReturnValue(null);
  m.record.mockImplementation((_id: string, reads: TaskTokenRead['sessions']) => {
    const { totalTokens, totalCostUsd } = reads.get('s1')!;
    return { totalTokens, totalCostUsd };
  });
});

describe('tokenStatsService.recomputeForTask', () => {
  it('a Stop hook during a recompute runs one more, so the stats include its turn', async () => {
    const first = deferred<TaskTokenRead>();
    m.aggregate
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(readOf(2))
      .mockResolvedValue(readOf(3));

    const running = tokenStatsService.recomputeForTask('t1');
    // Two more Stops while the first read is out: they fold into one rerun.
    void tokenStatsService.recomputeForTask('t1');
    void tokenStatsService.recomputeForTask('t1');
    first.resolve(readOf(1));
    await running;

    expect(m.aggregate).toHaveBeenCalledTimes(2);
    expect(m.broadcast).toHaveBeenLastCalledWith('tokenStats:totals', {
      taskId: 't1',
      totalTokens: 2,
      totalCostUsd: 2,
    });
  });
});

it("counts none of the main task's turns in a task that began with a copy of its conversation", async () => {
  m.aggregate.mockResolvedValue(readOf(1));
  const isCopy = () => m.aggregate.mock.lastCall![2].isCopy;
  await tokenStatsService.recomputeForTask('t1');
  expect(isCopy()).toBe(false);
  m.forkedFrom.mockReturnValue('main-session');
  await tokenStatsService.recomputeForTask('t1');
  expect(isCopy()).toBe(true);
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
    m.aggregate.mockReturnValueOnce(first.promise).mockResolvedValue(readOf(2));

    const backfill = tokenStatsService.backfillPending();
    disposeClaude();
    first.resolve(readOf(1));
    await backfill;

    expect(m.aggregate).toHaveBeenCalledTimes(1);
    expect(m.record).not.toHaveBeenCalled();
  });

  it('a turn that ended during a read gets no rerun', async () => {
    const { tokenStatsService, disposeClaude } = await load();
    const first = deferred<TaskTokenRead>();
    m.aggregate.mockReturnValueOnce(first.promise).mockResolvedValue(readOf(2));

    const running = tokenStatsService.recomputeForTask('t1');
    void tokenStatsService.recomputeForTask('t1');
    disposeClaude();
    first.resolve(readOf(1));
    await running;

    expect(m.aggregate).toHaveBeenCalledTimes(1);
    expect(m.record).not.toHaveBeenCalled();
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
