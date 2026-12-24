import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { clock, type Unsubscribe } from '@renderer/platform';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import {
  LIST_DEFAULTS,
  loadListWidth,
  resetListWidth,
  saveListWidth,
  type ListMode,
} from './inspectorWidths';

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
   *  while split), or the user set another: `setPct`, their share of the
   *  split, none for a column they folded. */
  onPlannedWidthOver?: (setPct?: number) => void;
}) {
  const dragged = useRef(false);
  // The pointer is down on the divider. Apart from the claim (`dragged`), which
  // the first change takes and which outlasts the pointer: a close of the editor
  // just after a press still squeezes the column, and that is nobody's fold.
  const pressed = useRef(false);
  const { gesture, press } = useMemo(() => {
    const once = { once: true, capture: true };
    // A press that moved nothing makes no change to claim, so the claim lapses
    // shortly after the pointer or key lets go.
    let lapse: Unsubscribe | undefined;
    const end = () => {
      lapse?.();
      lapse = clock.after(GESTURE_LAPSE_MS, () => (dragged.current = false));
    };
    const release = () => {
      pressed.current = false;
    };
    const claim = () => {
      lapse?.();
      dragged.current = true;
      for (const type of ['pointerup', 'pointercancel', 'keyup']) {
        window.addEventListener(type, end, once);
      }
    };
    return {
      gesture: claim,
      press: () => {
        claim();
        pressed.current = true;
        for (const type of ['pointerup', 'pointercancel']) {
          window.addEventListener(type, release, once);
        }
      },
    };
  }, []);

  // The width (%) the column has while open: as it split, then the person's,
  // or the one the flag folded it from. The mode's: a change of mode takes
  // the other's own.
  const openPct = useRef(LIST_DEFAULTS[mode]);
  // Mid-motion it splits as wide as the narrow column was, or (going narrow)
  // where it was, so it doesn't move. Kept while split (`splitAt`): the library
  // re-sizes a panel whose default changes, so the motion's end must not hand
  // it another. The motion's width arrives with the render that splits and wins.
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
  // waits a frame. A column on its rail stays there, and opens at that width.
  const frame = useRef(0);
  const columnRef = useCallback(
    (element: HTMLDivElement | null) => {
      cancelAnimationFrame(frame.current);
      if (!element) return;
      dragged.current = false;
      pressed.current = false;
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
    /** The flag folds the column from this width (%): it opens there again. */
    onFold: (fromPct: number) => {
      openPct.current = fromPct;
    },
    /** The column's content: sizes the column as it splits or the mode changes. */
    columnRef,
    /** A key on the divider: the layout change it makes is the user's. */
    gesture,
    /** A press on the divider: a gesture, and `pressed` until the pointer lets go. */
    press,
    pressed: () => pressed.current,
    /** Saves the width the user set; any other layout change passes. */
    onLayoutChanged: (layout: Partial<Record<string, number>>) => {
      const panel = panelRef.current;
      if (!dragged.current || layout.list === undefined || !panel) return;
      dragged.current = false;
      saveListWidth(mode, panel);
      if (panel.isCollapsed()) {
        onPlannedWidthOver?.();
        return;
      }
      openPct.current = loadListWidth(mode);
      onPlannedWidthOver?.(openPct.current);
    },
    /** Back to the mode's default, kept as the user's choice. */
    reset: () => {
      // Saved here, not from the panel: a tight split gives it another width.
      // So the press that led here claims no change, the next one included.
      dragged.current = false;
      resetListWidth(mode);
      openPct.current = LIST_DEFAULTS[mode];
      panelRef.current?.resize(`${openPct.current}%`);
      onPlannedWidthOver?.(openPct.current);
    },
  };
}
