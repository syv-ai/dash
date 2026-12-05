import { describe, it, expect, vi } from 'vitest';

const m = vi.hoisted(() => ({
  aggregate: vi.fn(),
  broadcast: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@main/utils/broadcast', () => ({ broadcast: m.broadcast }));
vi.mock('@main/db', () => ({
  DatabaseService: {
    getTask: (id: string) => ({ id, path: '/w', previousPath: null }),
    getTaskSessions: () => [{ sessionId: 's1', transcriptPath: null }],
    updateTaskTokenStats: m.update,
  },
}));
vi.mock('../taskTokenAggregator', () => ({ aggregateTokenStats: m.aggregate }));

import { tokenStatsService } from '../TokenStatsService';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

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
