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

/** The layout store's planned share, as `ActiveTaskInspector` reads it. */
let planned: number | undefined;
const release = () => {
  planned = undefined;
};

/** The list column's panel: the widths it was resized to. */
function listPanel() {
  const resizes: string[] = [];
  const handle = {
    isCollapsed: () => false,
    resize: (size: string) => void resizes.push(size),
    getSize: () => ({ asPercentage: parseFloat(resizes.at(-1) ?? '0'), inPixels: 0 }),
  } as unknown as PanelImperativeHandle;
  return { resizes, ref: { current: handle } };
}

/** Past the frame the column takes its width in. */
const frame = () => act(() => vi.advanceTimersByTimeAsync(20));

/** A task's sidebar split beside its editor: the column mounts, and its frame runs. */
async function splitColumn(mode: Mode = 'normal') {
  const panel = listPanel();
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
