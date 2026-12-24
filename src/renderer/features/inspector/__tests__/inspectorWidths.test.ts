import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  defaultExpandedPct,
  listOpening,
  listWidthFrom,
  loadListWidth,
  saveListWidth,
  loadInspectorWidths,
  saveInspectorWidth,
} from '../inspectorWidths';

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

describe('stored widths', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads what the person set and no more, an earlier build's `wide` unread", () => {
    stubStorage(
      new Map([['dash:inspector-widths', JSON.stringify({ narrow: 30, wide: 55, expanded: 400 })]]),
    );
    expect(loadInspectorWidths()).toEqual({ narrow: 30, expanded: null });
  });

  it('keeps one width beside the other, and forgets one put back to its default', () => {
    stubStorage(new Map());
    saveInspectorWidth('narrow', 30);
    saveInspectorWidth('expanded', 60);
    saveInspectorWidth('expanded', 0);
    expect(loadInspectorWidths()).toEqual({ narrow: 30, expanded: 60 });
    saveInspectorWidth('expanded', null);
    expect(loadInspectorWidths()).toEqual({ narrow: 30, expanded: null });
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
    expect(loadInspectorWidths()).toEqual({ narrow: null, expanded: null });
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

describe('listOpening', () => {
  it('opens at the known width, never under the least, and only fits where the widest holds the least', () => {
    const at = (openPct: number, groupPx: number) =>
      listOpening({ openPct, leastPx: 250, mostPct: 50, groupPx });
    expect(at(30, 1000)).toEqual({ pct: 30, fits: true });
    expect(at(20, 1000)).toEqual({ pct: 25, fits: true });
    expect(at(30, 400)).toEqual({ pct: 50, fits: false });
  });
});

describe('defaultExpandedPct', () => {
  it('is the list, the gutter and the editor, as a share of the window', () => {
    expect(defaultExpandedPct({ groupPx: 2000, listPx: 332, editorPx: 660 })).toBe(50);
  });
});
