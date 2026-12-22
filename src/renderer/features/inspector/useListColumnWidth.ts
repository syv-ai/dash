import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { clock, type Unsubscribe } from '@renderer/platform';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import { LIST_DEFAULTS, loadListWidth, saveListWidth, type ListMode } from './inspectorWidths';

/** How long a layout change stays the user's once the pointer or key lets go,
 *  in ms: the library reports the last one a little after. */
const GESTURE_LAPSE_MS = 300;

/**
 * The expanded sidebar's list column width: its mode's own (`loadListWidth`),
 * taken as it splits and as the mode changes; saved only when the user sets it
 * on the divider, so a clamp never overwrites it.
 */
export function useListColumnWidth({
  split,
  plannedPct,
  mode,
  panelRef,
  onPlannedWidthOver,
}: {
  /** The list column is mounted beside the editor. */
  split: boolean;
  /** The width the layout store planned, mid-motion or after a landing. */
  plannedPct: number | undefined;
  mode: ListMode;
  panelRef: RefObject<PanelImperativeHandle | null>;
  /** The planned width is over: the column has taken it (the split keeps it
   *  while split), or the user set another. */
  onPlannedWidthOver?: () => void;
}) {
  const dragged = useRef(false);
  // A press that moved nothing makes no change to claim, so the claim lapses
  // shortly after the pointer or key lets go.
  const gesture = useMemo(() => {
    let lapse: Unsubscribe | undefined;
    const end = () => {
      lapse?.();
      lapse = clock.after(GESTURE_LAPSE_MS, () => (dragged.current = false));
    };
    return () => {
      lapse?.();
      dragged.current = true;
      window.addEventListener('pointerup', end, { once: true, capture: true });
      window.addEventListener('keyup', end, { once: true, capture: true });
    };
  }, []);

  // Mid-motion it splits as wide as the narrow column was, or (going narrow)
  // where it was, so it doesn't move. Kept while split (`splitAt`): the library
  // re-sizes a panel whose default changes, so the motion's end must not hand
  // it another. The motion's width arrives with the render that splits and wins.
  // The width (%) the column has while open: as it split, then the person's.
  const openPct = useRef(LIST_DEFAULTS[mode]);
  const plannedPctRef = useRef(plannedPct);
  plannedPctRef.current = plannedPct;
  // Read in the column's frame, not a dependency of its callback: a caller's
  // inline function would hand React a new ref each render, and each would
  // resize the column again, over a drag in progress.
  const plannedOverRef = useRef(onPlannedWidthOver);
  plannedOverRef.current = onPlannedWidthOver;
  const [splitAt, setSplitAt] = useState<number | null>(null);
  const width = plannedPct ?? splitAt ?? loadListWidth(mode);
  if (!split && splitAt !== null) setSplitAt(null);
  if (split && splitAt !== width) setSplitAt(width);

  // As it splits, and as the mode changes while split, the column takes that
  // width: the callback is the mode's, so React hands the element over again
  // on each. The group registers its panels after this commit, so the resize
  // waits a frame; a column folded to its rail keeps the width it unfolds to.
  const frame = useRef(0);
  const columnRef = useCallback(
    (element: HTMLDivElement | null) => {
      cancelAnimationFrame(frame.current);
      if (!element) return;
      dragged.current = false;
      openPct.current = plannedPctRef.current ?? loadListWidth(mode);
      frame.current = requestAnimationFrame(() => {
        const panel = panelRef.current;
        const planned = plannedPctRef.current;
        openPct.current = planned ?? loadListWidth(mode);
        if (panel && !panel.isCollapsed()) panel.resize(`${openPct.current}%`);
        if (planned !== undefined) plannedOverRef.current?.();
      });
    },
    [mode, panelRef],
  );

  return {
    /** Where the list splits, as a percentage of the row. */
    width,
    /** The width (%) to open the column at from its rail. */
    openPct: () => openPct.current,
    /** The column's content: sizes the column as it splits or the mode changes. */
    columnRef,
    /** A press or key on the divider: the layout change it makes is the user's. */
    gesture,
    /** Saves the width the user set; any other layout change passes. */
    onLayoutChanged: (layout: Partial<Record<string, number>>) => {
      const panel = panelRef.current;
      if (!dragged.current || layout.list === undefined || !panel) return;
      dragged.current = false;
      saveListWidth(mode, panel);
      if (!panel.isCollapsed()) openPct.current = loadListWidth(mode);
      onPlannedWidthOver?.();
    },
    /** Back to the mode's default, kept as the user's choice. */
    reset: () => {
      dragged.current = true;
      panelRef.current?.resize(`${LIST_DEFAULTS[mode]}%`);
      // A squeezed column can't take it: the claim would pass to whatever
      // moves the column next. (The library reports the change within the call.)
      dragged.current = false;
    },
  };
}
