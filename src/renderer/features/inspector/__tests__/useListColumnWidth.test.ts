// @vitest-environment happy-dom
import { useLayoutEffect } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import { useListColumnWidth } from '../useListColumnWidth';

/*
 * The expanded sidebar's list column width as a render sees it, the layout
 * store's planned share stood in for by `planned`, which the column's "the
 * planned width is over" releases as the store does.
 */

type Mode = 'normal' | 'review';

const stored = () => JSON.parse(localStorage.getItem('dash:inspector-widths')!);
/** The window hears `type`. */
const hear = (type: string) => act(() => void window.dispatchEvent(new Event(type)));
/** The layout store's planned share, as `ActiveTaskInspector` reads it. */
let planned: number | undefined;
const release = () => {
  planned = undefined;
};

/** The list column's panel: the widths it was resized to. */
function listPanel(collapsed = false) {
  const resizes: string[] = [];
  const handle = {
    isCollapsed: () => collapsed,
    resize: (size: string) => void resizes.push(size),
    getSize: () => ({ asPercentage: parseFloat(resizes.at(-1) ?? '0'), inPixels: 0 }),
  } as unknown as PanelImperativeHandle;
  return { resizes, ref: { current: handle } };
}

/** Past the frame the column takes its width in. */
const frame = () => act(() => vi.advanceTimersByTimeAsync(20));

/** A task's sidebar split beside its editor: the column mounts, and its frame runs. */
async function splitColumn(mode: Mode = 'normal', collapsed = false) {
  const panel = listPanel(collapsed);
  const element = document.createElement('div');
  const { result, rerender } = renderHook(() => {
    const column = useListColumnWidth({
      split: true,
      plannedPct: planned,
      mode,
      panelRef: panel.ref,
      onPlannedWidthOver: release,
    });
    // As a `ref` prop: the element is handed over again only to a callback that changed.
    const { columnRef } = column;
    useLayoutEffect(() => {
      columnRef(element);
      return () => columnRef(null);
    }, [columnRef]);
    return column;
  });
  await frame();
  return {
    panel,
    async enter(next: Mode) {
      mode = next;
      rerender();
      await frame();
    },
    rerender: () => rerender(),
    width: () => result.current.width,
    rendered: () => result.current,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem('dash:inspector-widths', JSON.stringify({ list: 40, reviewList: 55 }));
  planned = undefined;
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('a planned list share', () => {
  it('sizes the column as it splits, and the split keeps it once taken', async () => {
    planned = 22;
    const column = await splitColumn();
    expect(column.panel.resizes).toEqual(['22%']);
    expect(planned).toBeUndefined();
    column.rerender();
    expect(column.width()).toBe(22);
  });

  it("is over once taken: review mode then gives the column review mode's own width", async () => {
    planned = 22;
    const column = await splitColumn();
    column.rerender();
    await column.enter('review');
    expect(column.panel.resizes.at(-1)).toBe('55%');
  });

  it("is over once taken: the next task's column splits at the stored width", async () => {
    planned = 22;
    await splitColumn();
    const next = await splitColumn();
    expect(next.panel.resizes).toEqual(['40%']);
  });
});

describe('a column on its rail', () => {
  it("opens at the planned share it split at, else the mode's own", async () => {
    planned = 22;
    const column = await splitColumn('normal', true);
    expect(column.panel.resizes).toEqual([]);
    expect(column.rendered().openPct()).toBe(22);
    column.rerender();
    await column.enter('review');
    expect(column.rendered().openPct()).toBe(55);
  });

  it("a reset it has no room to take claims no later change as the person's", async () => {
    const column = await splitColumn('normal', true);
    column.rendered().reset();
    // Opened since, by the split.
    column.panel.ref.current.isCollapsed = () => false;
    column.panel.ref.current.resize('50%');
    column.rendered().onLayoutChanged({ main: 50, list: 50 });
    expect(stored().list).toBe(30);
  });

  it('opens at the width it folded from, in the mode it folded in only', async () => {
    const column = await splitColumn('normal');
    column.rendered().onFold(42);
    expect(column.rendered().openPct()).toBe(42);
    await column.enter('review');
    expect(column.rendered().openPct()).toBe(55);
    column.rendered().onFold(48);
    await column.enter('normal');
    expect(column.rendered().openPct()).toBe(40);
  });
});

describe('the divider', () => {
  it("a reset is kept as the mode's default where the split gives the column more", async () => {
    const column = await splitColumn('review');
    const panel = column.panel.ref.current;
    // Too tight for the default: the panel takes its least, and says so.
    panel.resize = () => {
      column.panel.resizes.push('60%');
      column.rendered().onLayoutChanged({ main: 40, list: 60 });
    };
    column.rendered().reset();
    expect(stored().reviewList).toBe(45);
  });

  it.each(['pointerup', 'pointercancel'])(
    'is pressed until %s, past the first change under it',
    async (ended) => {
      const column = await splitColumn();
      column.rendered().press();
      column.rendered().onLayoutChanged({ main: 60, list: 40 });
      expect(column.rendered().pressed()).toBe(true);
      hear(ended);
      expect(column.rendered().pressed()).toBe(false);
    },
  );

  it("a cancelled press claims no later change as the person's", async () => {
    const column = await splitColumn();
    column.rendered().press();
    hear('pointercancel');
    vi.advanceTimersByTime(1000);
    column.panel.ref.current.resize('50%');
    column.rendered().onLayoutChanged({ main: 50, list: 50 });
    expect(stored().list).toBe(40);
  });
});
