import { describe, expect, it } from 'vitest';
import { createLeftWidth, leftOpenPx, type ShellReport } from '../leftWidth';
import { LEFT_SIDEBAR_MAX_PCT, MAIN_MIN_PX } from '../shellFit';

const TASK = 'sidebar,main,changes';
const OVERVIEW = 'sidebar,main';
const RAIL_PCT = 4;
/** The person's own report, the share asked for shown in full, but for `but`. */
const open = (asked: number, set = TASK, but: Partial<ShellReport> = {}): ShellReport => ({
  set,
  asked,
  shown: asked,
  inspectorShown: 26,
  dashAsked: false,
  collapsed: false,
  ...but,
});
const railed = (): ShellReport => open(RAIL_PCT, TASK, { collapsed: true });

describe('the kept share of the app sidebar', () => {
  it.each<[string, ShellReport[], number]>([
    ['a new share asked for while open', [open(18), open(22)], 22],
    ['not the rail it was dragged or collapsed to', [open(18), open(22), railed()], 22],
    [
      "not a set's own stored layout, its first report",
      [open(18), open(22), open(25, OVERVIEW)],
      22,
    ],
    [
      'what is asked for in a set after its first report',
      [open(18, OVERVIEW), open(21, OVERVIEW)],
      21,
    ],
    [
      'not a set seen before, as it comes back',
      [open(18), open(22), open(25, OVERVIEW), open(22, OVERVIEW), open(30)],
      22,
    ],
    ['not a report with the share asked before: the window clamping it', [open(18), open(18)], 20],
    ['not a share Dash asked for', [open(18), open(22), open(26, TASK, { dashAsked: true })], 22],
    [
      'not the share it shows clamped, taken down by an ask for another panel',
      [open(18), open(22), open(22, TASK, { shown: 25 }), open(25)],
      22,
    ],
    [
      'not what a widened task sidebar leaves it',
      [open(18), open(22), open(19, TASK, { inspectorShown: 60 })],
      22,
    ],
    [
      'not a rail the widening window snaps open',
      [open(18), open(22), railed(), open(RAIL_PCT)],
      22,
    ],
  ])('is %s', (_, reports, kept) => {
    const width = createLeftWidth(20);
    for (const report of reports) width.report(report);
    expect(width.keptPct()).toBe(kept);
  });

  it('with none kept yet is the first open one seen', () => {
    const width = createLeftWidth(null);
    expect(width.report(railed())).toBe(false);
    expect(width.keptPct()).toBeNull();
    expect(width.report(open(19, OVERVIEW))).toBe(true);
    expect(width.report(open(25))).toBe(false);
    expect(width.keptPct()).toBe(19);
  });

  it('with none kept yet is not a share Dash asked for, as the window clamps it later', () => {
    const width = createLeftWidth(null);
    width.report(railed());
    width.report(open(24, TASK, { dashAsked: true }));
    expect(width.report(open(24, TASK, { shown: 25 }))).toBe(false);
    expect(width.keptPct()).toBeNull();
    expect(width.report(open(21))).toBe(true);
  });
});

describe('how wide the app sidebar opens', () => {
  const room = { groupPx: 1400, leftMinPx: 240, inspectorMinPx: 250 };
  const openAt = (keptPct: number, centrePx: number, inspectorPx: number | null) =>
    leftOpenPx({ keptPct, nowPx: 56, centrePx, inspectorPx, room });

  it('at its kept share where it fits', () => {
    expect(openAt(20, 1344, null)).toBeCloseTo(280);
  });

  it("takes the task sidebar's room once the centre has none, down to its least", () => {
    expect(openAt(25, MAIN_MIN_PX, 700)).toBeCloseTo(350);
    expect(openAt(25, MAIN_MIN_PX, 250 + 200)).toBeCloseTo(256);
  });

  it('narrower only where neither has the room, never under its least', () => {
    expect(openAt(25, MAIN_MIN_PX + 100, 250 + 100)).toBeCloseTo(256);
    expect(openAt(25, MAIN_MIN_PX, 250)).toBe(240);
    expect(openAt(10, 1344, null)).toBe(240);
  });

  it('never over its widest share', () => {
    expect(openAt(40, 1344, null)).toBeCloseTo((LEFT_SIDEBAR_MAX_PCT / 100) * 1400);
  });
});
