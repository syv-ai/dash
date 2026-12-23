import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  defaultExpandedPct,
  handOffWidth,
  listOpening,
  listWidthFrom,
  loadListWidth,
  saveListWidth,
  loadInspectorWidths,
  narrowFromList,
  planExpand,
  SIDEBAR_GUTTER_PX,
  saveInspectorWidth,
  storedExpandedWidth,
  widthOnExpandedToggle,
  widthOnShow,
} from '../inspectorWidths';

const bounds = { min: 14, max: 65 };

/** `localStorage` over `store`, as `platform/storage` reads it (`window.localStorage`). */
function stubStorage(store: Map<string, string>) {
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
}

describe('handOffWidth', () => {
  it('gives the room a collapsing left sidebar frees to the task sidebar', () => {
    expect(handOffWidth({ inspector: 50, leftBefore: 18, leftAfter: 3, ...bounds })).toBe(65);
    expect(handOffWidth({ inspector: 40, leftBefore: 18, leftAfter: 3, ...bounds })).toBe(55);
  });

  it('takes the room an expanding left sidebar needs back from the task sidebar', () => {
    expect(handOffWidth({ inspector: 55, leftBefore: 3, leftAfter: 18, ...bounds })).toBe(40);
  });

  it('stays within the task sidebar bounds; the centre absorbs the rest', () => {
    expect(handOffWidth({ inspector: 60, leftBefore: 20, leftAfter: 3, ...bounds })).toBe(65);
    expect(handOffWidth({ inspector: 20, leftBefore: 3, leftAfter: 18, ...bounds })).toBe(14);
  });

  it('round-trips: collapse then expand restores the width', () => {
    const collapsed = handOffWidth({ inspector: 45, leftBefore: 18, leftAfter: 3, ...bounds });
    expect(handOffWidth({ inspector: collapsed, leftBefore: 3, leftAfter: 18, ...bounds })).toBe(
      45,
    );
  });
});

const widths = { narrow: 26, expanded: 50 };

describe('widthOnExpandedToggle', () => {
  it('eases a shown sidebar to the state’s width', () => {
    expect(widthOnExpandedToggle({ expanded: true, collapsed: false, widths })).toBe(50);
    expect(widthOnExpandedToggle({ expanded: false, collapsed: false, widths })).toBe(26);
  });

  it('keeps a collapsed sidebar collapsed when it goes narrow behind it', () => {
    expect(widthOnExpandedToggle({ expanded: false, collapsed: true, widths })).toBeNull();
  });

  it('shows a collapsed sidebar when it expands', () => {
    expect(widthOnExpandedToggle({ expanded: true, collapsed: true, widths })).toBe(50);
  });
});

describe('widthOnShow', () => {
  const narrowMax = 40;

  it('comes back at the width it collapsed from, narrow or expanded', () => {
    const expanded = { expandedAtCollapse: true, expanded: true, restored: 57, widths, narrowMax };
    expect(widthOnShow(expanded)).toBeNull();
    const narrow = { expandedAtCollapse: false, expanded: false, restored: 30, widths, narrowMax };
    expect(widthOnShow(narrow)).toBeNull();
  });

  it('takes the narrow width when it went narrow while collapsed', () => {
    expect(
      widthOnShow({ expandedAtCollapse: true, expanded: false, restored: 57, widths, narrowMax }),
    ).toBe(26);
  });

  it('takes the expanded width when it expanded while collapsed', () => {
    expect(
      widthOnShow({ expandedAtCollapse: false, expanded: true, restored: 30, widths, narrowMax }),
    ).toBe(50);
  });

  it('narrows a layout persisted expanded', () => {
    expect(
      widthOnShow({ expandedAtCollapse: false, expanded: false, restored: 55, widths, narrowMax }),
    ).toBe(26);
  });
});

describe('stored widths', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the expanded width, and leaves an earlier build's `wide` unread", () => {
    const store = new Map<string, string>([
      ['dash:inspector-widths', JSON.stringify({ narrow: 30, wide: 55 })],
    ]);
    stubStorage(store);
    expect(storedExpandedWidth()).toBeNull();
    expect(loadInspectorWidths()).toEqual({ narrow: 30, expanded: 50 });
    saveInspectorWidth('expanded', 60);
    expect(storedExpandedWidth()).toBe(60);
    expect(loadInspectorWidths()).toEqual({ narrow: 30, expanded: 60 });
  });
});

/** The list column's panel, open at `pct` (or folded to its rail). */
const panelAt = (pct: number, collapsed = false) => ({
  isCollapsed: () => collapsed,
  getSize: () => ({ asPercentage: pct }),
});

describe('list column widths', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('defaults per mode: the tree 30%, review mode 45%', () => {
    expect(listWidthFrom('normal', {})).toBe(30);
    expect(listWidthFrom('review', {})).toBe(45);
  });

  it('keeps each mode its own dragged width', () => {
    const stored = { list: 28, reviewList: 52 };
    expect(listWidthFrom('normal', stored)).toBe(28);
    expect(listWidthFrom('review', stored)).toBe(52);
  });

  it('stores beside the sidebar widths without dropping them', () => {
    const store = new Map<string, string>([
      ['dash:inspector-widths', JSON.stringify({ narrow: 30, expanded: 55 })],
    ]);
    stubStorage(store);
    saveListWidth('review', panelAt(50));
    saveInspectorWidth('narrow', 27);
    expect(JSON.parse(store.get('dash:inspector-widths')!)).toEqual({
      narrow: 27,
      expanded: 55,
      reviewList: 50,
    });
    expect(loadListWidth('review')).toBe(50);
    expect(loadListWidth('normal')).toBe(30);
  });

  it('each mode keeps its own expanded list width through storage', () => {
    stubStorage(new Map());
    saveListWidth('normal', panelAt(28));
    saveListWidth('review', panelAt(52));
    expect(loadListWidth('normal')).toBe(28);
    expect(loadListWidth('review')).toBe(52);
  });

  it('a bad stored value reads as the defaults', () => {
    stubStorage(new Map([['dash:inspector-widths', '{not json']]));
    expect(loadInspectorWidths()).toEqual({ narrow: 26, expanded: 50 });
    expect(loadListWidth('review')).toBe(45);
  });

  it('never stores the rail of a folded column as its width', () => {
    const store = new Map<string, string>();
    stubStorage(store);
    saveListWidth('normal', panelAt(6.048, true));
    expect(store.has('dash:inspector-widths')).toBe(false);
    saveListWidth('normal', panelAt(33));
    expect(loadListWidth('normal')).toBe(33);
  });
});

describe('planExpand', () => {
  const base = { groupPx: 1400, listPx: 300, expandedPct: 46, freedPx: 0, listMaxPct: 50 };

  it('eases to the remembered width, the list keeping its px', () => {
    const plan = planExpand({ ...base, maxPx: 1100 });
    expect(plan.panelPx).toBe(644);
    expect((plan.listPct / 100) * (plan.panelPx - SIDEBAR_GUTTER_PX)).toBeCloseTo(300);
  });

  it('adds the room the collapsing left sidebar frees', () => {
    expect(planExpand({ ...base, freedPx: 210, maxPx: 1100 }).panelPx).toBe(854);
  });

  it('is wide enough for the editor beside a wide list', () => {
    const plan = planExpand({ ...base, listPx: 400, maxPx: 1100 });
    expect(plan.panelPx).toBe(808);
    expect(plan.listPct).toBe(50);
  });

  it('stops at the room there is, the list giving way only then', () => {
    const plan = planExpand({ ...base, listPx: 400, maxPx: 700 });
    expect(plan.panelPx).toBe(700);
    expect(plan.listPct).toBe(50);
  });
});

describe('listOpening', () => {
  it('opens at the known width, never under the least, and only fits where the widest holds the least', () => {
    const at = (openPct: number, groupPx: number) =>
      listOpening({ openPct, leastPx: 250, mostPct: 50, groupPx });
    expect(at(30, 1000)).toEqual({ pct: 30, fits: true });
    expect(at(20, 1000)).toEqual({ pct: 25, fits: true });
    expect(at(30, 400)).toEqual({ pct: 50, fits: false });
  });
});

describe('narrowFromList', () => {
  it('is as wide as the list panel, within bounds', () => {
    expect(narrowFromList({ groupPx: 1400, listPx: 350, min: 14, max: 40 })).toBe(25);
    expect(narrowFromList({ groupPx: 1400, listPx: 100, min: 14, max: 40 })).toBe(14);
    expect(narrowFromList({ groupPx: 1400, listPx: 700, min: 14, max: 40 })).toBe(40);
  });
});

describe('defaultExpandedPct', () => {
  it('is the list, the gutter and the editor, as a share of the window', () => {
    expect(defaultExpandedPct({ groupPx: 2000, listPx: 332, editorPx: 660 })).toBe(50);
  });
});
