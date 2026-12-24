/*
 * The task sidebar's two widths, in % of the window: narrow (one column)
 * and expanded (the editor beside it), as the person last set them.
 */
import { storage, type StorageKey } from '@renderer/platform';

/** Null: never set, or put back to its default. */
export interface InspectorWidths {
  narrow: number | null;
  expanded: number | null;
}

/** As stored: `list` and `reviewList` are the expanded list column's, per
 *  mode. An earlier build's `wide` (the expanded width when the editor sat at
 *  the list's right) is left unread: the first expand takes the default. */
interface Stored {
  narrow?: unknown;
  expanded?: unknown;
  list?: unknown;
  reviewList?: unknown;
}

function valid(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 100;
}

/** One JSON object under `name`; anything else reads as `empty`. */
function jsonKey<T>(name: string, empty: T): StorageKey<T> {
  return {
    name,
    decode: (raw) => {
      const saved: unknown = raw === null ? null : JSON.parse(raw);
      return saved && typeof saved === 'object' ? (saved as T) : empty;
    },
    encode: (value) => JSON.stringify(value),
  };
}

const WIDTHS = jsonKey<Stored>('dash:inspector-widths', {});

const readStored = (): Stored => storage.get(WIDTHS);

/** Storage full or unavailable: the default width serves next time. */
const writeStored = (patch: Stored): void => storage.set(WIDTHS, { ...readStored(), ...patch });

export function loadInspectorWidths(): InspectorWidths {
  const { narrow, expanded } = readStored();
  return {
    narrow: valid(narrow) ? narrow : null,
    expanded: valid(expanded) ? expanded : null,
  };
}

/** Remember one of the widths, keeping the other; null forgets it. */
export function saveInspectorWidth(which: keyof InspectorWidths, pct: number | null): void {
  if (pct !== null && !valid(pct)) return;
  writeStored({ [which]: pct ?? undefined });
}

/*
 * The expanded sidebar's list column, in % of the sidebar: one width per
 * mode, since review mode's column reads better wider than the tree. Only a
 * width the user drags is kept.
 */

export type ListMode = 'normal' | 'review';

/** Each mode's default list column width (%). */
export const LIST_DEFAULTS: Record<ListMode, number> = { normal: 30, review: 45 };

/** A mode's list column width (%) from what is stored, else the mode's default. */
export function listWidthFrom(mode: ListMode, stored: Stored): number {
  const own = mode === 'review' ? stored.reviewList : stored.list;
  return valid(own) ? own : LIST_DEFAULTS[mode];
}

export function loadListWidth(mode: ListMode): number {
  return listWidthFrom(mode, readStored());
}

/**
 * How the list column opens from its rail in a split `groupPx` wide: at `pct`,
 * its known width, never under its least; `fits`, whether its widest share
 * (`mostPct`) has room for that least.
 */
export function listOpening({
  openPct,
  leastPx,
  mostPct,
  groupPx,
}: {
  openPct: number;
  leastPx: number;
  mostPct: number;
  groupPx: number;
}): { pct: number; fits: boolean } {
  const leastPct = (leastPx / groupPx) * 100;
  return { pct: Math.min(mostPct, Math.max(openPct, leastPct)), fits: leastPct <= mostPct };
}

function storeListWidth(mode: ListMode, pct: number): void {
  writeStored(mode === 'review' ? { reviewList: pct } : { list: pct });
}

/** The list column's panel as the store reads it (`PanelImperativeHandle`). */
export interface ListPanel {
  isCollapsed(): boolean;
  getSize(): { asPercentage: number };
}

/** Remember the mode's list column width: the panel's, while it is open. A
 *  folded column is at its rail, which is never a width to come back to. */
export function saveListWidth(mode: ListMode, panel: ListPanel): void {
  if (panel.isCollapsed()) return;
  const pct = panel.getSize().asPercentage;
  if (!valid(pct)) return;
  storeListWidth(mode, pct);
}

/** Remember the mode's default as its list column width. */
export function resetListWidth(mode: ListMode): void {
  storeListWidth(mode, LIST_DEFAULTS[mode]);
}

/** The task sidebar's padding at its end (px): the narrow column is the
 *  panel less it, and the split's list panel is the column plus the same
 *  gutter before the editor. */
export const SIDEBAR_GUTTER_PX = 8;

/** The expanded width (%) before the user has set one: the list (`listPx`,
 *  the split's list panel) beside an editor `editorPx` wide. */
export function defaultExpandedPct({
  groupPx,
  listPx,
  editorPx,
}: {
  groupPx: number;
  listPx: number;
  editorPx: number;
}): number {
  return ((listPx + editorPx + SIDEBAR_GUTTER_PX) / groupPx) * 100;
}
