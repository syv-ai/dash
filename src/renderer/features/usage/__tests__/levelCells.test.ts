import { describe, it, expect } from 'vitest';
import { resetClock, type AccountLimits } from '@shared/rateLimits';
import type { ContextUsage } from '@shared/statusLine';
import { formatTtr } from '@renderer/lib';
import { levelCells, type AccountUsage } from '../levels';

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
    expect(session?.tooltip.body).toMatch(/^0% /);
  });

  it("names the auto-compact window the share is of, as a share of the model's", () => {
    const body = (usage: ContextUsage) =>
      levelCells({ contextUsage: usage, showSession: true, showLimits: false, now: 0 })[0]!.tooltip
        .body;
    const usage = { used: 112_000, total: 1_000_000, percentage: 19 };
    expect(body({ ...usage, window: 590_000 })).toBe(
      "19% (112k tokens) of the auto-compact window, set to ~60% (~590k) of the model's 1M window.",
    );
    expect(body({ ...usage, window: 1_000_000 })).toBe(
      "19% (112k tokens) of the model's 1M window.",
    );
    // Not known yet: the share may already be of an auto-compact window.
    expect(body({ ...usage, used: 26_000, percentage: 7 })).toBe(
      "7% used (26k tokens). The model's window is 1M.",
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

  it('says what the tokens in the window are made of', () => {
    const [session] = levelCells({
      contextUsage: {
        used: 112_702,
        total: 1_000_000,
        percentage: 11,
        window: 1_000_000,
        lastRequest: { input: 2, cacheWrite: 4_700, cacheRead: 108_000, output: 491 },
      },
      showSession: true,
      showLimits: false,
      now: 0,
    });
    expect(session!.tooltip.body).toBe(
      "11% (113k tokens) of the model's 1M window.\n108k read from cache. 4.7k written to cache. 2 uncached.",
    );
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

  it('says where a press leads, and whose it is where there are several accounts', () => {
    const [session, five] = levelCells({
      contextUsage,
      rateLimits,
      account: 'Work',
      showSession: true,
      showLimits: true,
      now: 0,
    });
    expect(session!.pressName).toBeUndefined();
    expect(five!.pressName).toBe('5-hour limit used, 35%: show Settings › Usage');
    expect(five!.tooltip.lines?.[0]).toEqual({ label: 'Account', value: 'Work' });
    expect(five!.tooltip.body).toBe('Click for every account’s limits.');
    const alone = limitCell('fiveHour', rateLimits).tooltip;
    expect([alone.body, alone.lines?.[0]?.label]).toEqual(['Click for Settings › Usage.', 'Used']);
  });

  it('reads a reached limit full, its caption the clock time it resets at', () => {
    const cell = limitCell('fiveHour', {
      fiveHour: { usedPercentage: 100, resetsAt: 3600, reached: true },
    });
    expect([cell.pct, cell.caption]).toEqual([100, `Resets ${resetClock(3600, 0)}`]);
    expect(cell.tooltip.title).toBe('5-hour limit reached');
  });
});

describe("every account's column", () => {
  const cellsOf = (...everyAccount: Partial<AccountUsage>[]) =>
    levelCells({
      rateLimits,
      everyAccount: everyAccount.map((a) => ({
        id: 'a',
        name: 'Personal',
        limits: undefined,
        isCurrent: false,
        ...a,
      })),
      showSession: false,
      showLimits: true,
      now: 0,
    });
  const at = (usedPercentage: number, hours: number) => ({
    usedPercentage,
    resetsAt: hours * 3600,
  });

  it('shows the limit closest to full, names it, and has both in its tooltip', () => {
    const [cell] = cellsOf({ limits: { fiveHour: at(34, 2), sevenDay: at(12, 76) } });
    expect(cell).toMatchObject({ label: 'Personal', pct: 34, caption: '5-hour · 2h 0m' });
    expect(cell!.pressName).toBe('Personal, 5-hour limit used, 34%: show Settings › Usage');
    expect(cell!.tooltip.lines?.map((l) => l.label)).toEqual(['5-hour', 'Weekly']);
  });

  it('shows the weekly limit of two as full, as that one holds longer', () => {
    const reached = (hours: number) => ({ ...at(100, hours), reached: true as const });
    const [cell] = cellsOf({ limits: { fiveHour: reached(2), sevenDay: reached(76) } });
    expect(cell).toMatchObject({ pct: 100, caption: 'Weekly · 3d 4h' });
  });

  it('shows the limit that is reached before one that rounds to as full, and says so', () => {
    const [cell] = cellsOf({
      limits: { fiveHour: { ...at(100, 2), reached: true }, sevenDay: at(99.6, 76) },
    });
    expect(cell).toMatchObject({ pct: 100, caption: '5-hour · 2h 0m' });
    expect(cell!.pressName).toBe('Personal, 5-hour limit reached, 100%: show Settings › Usage');
  });

  it('keeps its place with no figure until there is one, and reads 0% with no window running', () => {
    const cells = cellsOf({ id: 'a' }, { id: 'b', limits: { sevenDay: null } });
    expect(cells.map((c) => [c.key, c.pct, c.caption])).toEqual([
      ['account:a', null, undefined],
      ['account:b', 0, 'Weekly'],
    ]);
  });
});
