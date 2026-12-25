import { describe, it, expect } from 'vitest';
import { resetClock, type AccountLimits } from '@shared/rateLimits';
import type { ContextUsage } from '@shared/statusLine';
import { formatTtr } from '@renderer/lib';
import { levelCells } from '../levels';

const rateLimits: AccountLimits = {
  fiveHour: { usedPercentage: 35, resetsAt: 0 },
  sevenDay: { usedPercentage: 59, resetsAt: 0 },
};
const contextUsage = { used: 40_000, total: 200_000, percentage: 20 };

const keys = (over: Partial<Parameters<typeof levelCells>[0]> = {}) =>
  levelCells({
    contextUsage,
    rateLimits,
    showSession: true,
    showLimits: true,
    now: 0,
    ...over,
  }).map((c) => [c.key, c.pct]);

describe('levelCells', () => {
  it("shows the session's context, then the limits", () => {
    expect(keys()).toEqual([
      ['session', 20],
      ['fiveHour', 35],
      ['sevenDay', 59],
    ]);
  });

  it('keeps the session before its first reply, with no figure', () => {
    expect(keys({ contextUsage: undefined })[0]).toEqual(['session', null]);
  });

  it('reads 0% for a session whose context was cleared', () => {
    // After /clear the status line sends no current usage: a reading of none used.
    const [session] = levelCells({
      contextUsage: { used: 0, total: 200_000, percentage: 0 },
      showSession: true,
      showLimits: false,
      now: 0,
    });
    expect(session?.pct).toBe(0);
    expect(session?.tooltip.lines).toContainEqual({ label: 'Used', value: '0%' });
  });

  it("names the auto-compact window the share is of, beside the model's", () => {
    const lines = (usage: ContextUsage) =>
      levelCells({ contextUsage: usage, showSession: true, showLimits: false, now: 0 })[0]!.tooltip
        .lines;
    const usage = { used: 336_000, total: 1_000_000, percentage: 56 };
    expect(lines({ ...usage, window: 600_000 })).toEqual([
      { label: 'Used', value: '56%' },
      { label: 'Tokens', value: '336k' },
      { label: 'Auto-compact window', value: 'about 600k' },
      { label: "Model's window", value: '1M' },
    ]);
    expect(lines({ ...usage, window: 1_000_000 })?.map((l) => l.label)).not.toContain(
      'Auto-compact window',
    );
  });

  it('names the window the session is measured against under its label, once known', () => {
    const caption = (window?: number) =>
      levelCells({
        contextUsage: { used: 360_000, total: 1_000_000, percentage: 60, window },
        showSession: true,
        showLimits: false,
        now: 0,
      })[0]!.caption;
    expect(caption(600_000)).toBe('vs ~600k');
    expect(caption(1_000_000)).toBe('vs 1M');
    expect(caption()).toBeUndefined();
  });

  it('breaks the tokens in the window out, and keeps the output apart from them', () => {
    const [session] = levelCells({
      contextUsage: {
        used: 336_000,
        total: 1_000_000,
        percentage: 34,
        lastRequest: { input: 1_000, cacheWrite: 15_000, cacheRead: 320_000, output: 2_000 },
      },
      showSession: true,
      showLimits: false,
      now: 0,
    });
    expect(session!.tooltip.lines).toEqual([
      { label: 'Used', value: '34%' },
      { label: 'Tokens', value: '336k' },
      { label: 'Read from cache', value: '320k' },
      { label: 'Written to cache', value: '15k' },
      { label: 'Uncached input', value: '1k' },
      { label: "Model's window", value: '1M' },
      { label: 'Last output, not counted', value: '2k' },
    ]);
  });

  it('leaves out what the settings hide, and the limits before the account reports them', () => {
    expect(keys({ showSession: false }).map(([k]) => k)).toEqual(['fiveHour', 'sevenDay']);
    expect(keys({ showLimits: false })).toEqual([['session', 20]]);
    expect(keys({ rateLimits: undefined })).toEqual([['session', 20]]);
  });

  it('shows no limit the account never reported, either one', () => {
    const { fiveHour, sevenDay } = rateLimits;
    expect(keys({ rateLimits: { sevenDay } })).toEqual([
      ['session', 20],
      ['sevenDay', 59],
    ]);
    expect(keys({ rateLimits: { fiveHour } })).toEqual([
      ['session', 20],
      ['fiveHour', 35],
    ]);
  });

  it('reads 0% for a window that has ended with nothing since', () => {
    const idle = { fiveHour: null, sevenDay: { usedPercentage: 59, resetsAt: 0 } };
    expect(keys({ rateLimits: idle })).toEqual([
      ['session', 20],
      ['fiveHour', 0],
      ['sevenDay', 59],
    ]);
  });
});

describe("a limit's cell", () => {
  /** The cell `levelCells` makes for `limit`, the account reporting `limits`. */
  const limitCell = (limit: 'fiveHour' | 'sevenDay', limits: AccountLimits) => {
    const cells = levelCells({ rateLimits: limits, showSession: false, showLimits: true, now: 0 });
    const cell = cells.find((c) => c.key === limit);
    if (!cell) throw new Error(`no ${limit} cell`);
    return cell;
  };

  it('rounds a running window, with its time to reset', () => {
    const cell = limitCell('fiveHour', { fiveHour: { usedPercentage: 34.6, resetsAt: 3600 } });
    expect([cell.pct, cell.caption]).toEqual([35, formatTtr(3600_000)]);
  });

  it('reads a window that is not running as 0%, with no reset time', () => {
    const cell = limitCell('sevenDay', { sevenDay: null });
    expect([cell.pct, cell.caption]).toEqual([0, undefined]);
    expect(cell.tooltip.lines).toEqual([{ label: 'Used', value: '0%' }]);
  });

  it('reads a reached limit full, its caption the clock time it resets at', () => {
    const cell = limitCell('fiveHour', {
      fiveHour: { usedPercentage: 100, resetsAt: 3600, reached: true },
    });
    expect([cell.pct, cell.caption]).toEqual([100, `Resets ${resetClock(3600, 0)}`]);
    expect(cell.tooltip.title).toBe('5-hour limit reached');
  });
});
