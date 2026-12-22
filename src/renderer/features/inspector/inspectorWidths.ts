/*
 * The task sidebar's two widths, in % of the window: narrow (one column)
 * and expanded (the editor beside it). It is one panel resized between them,
 * so the shell layout persists whichever is showing; this keeps the other.
 */
import { storage, type StorageKey } from '@renderer/platform';

export interface InspectorWidths {
  narrow: number;
  expanded: number;
}

const DEFAULTS: InspectorWidths = { narrow: 26, expanded: 50 };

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
  const saved = readStored();
  return {
    narrow: valid(saved.narrow) ? saved.narrow : DEFAULTS.narrow,
    expanded: storedExpandedWidth() ?? DEFAULTS.expanded,
  };
}

/** The expanded width (%) the user left it at, or null before the first:
 *  expanding then takes `defaultExpandedPct`. */
export function storedExpandedWidth(): number | null {
  const { expanded } = readStored();
  return valid(expanded) ? expanded : null;
}

/** Remember one of the widths, keeping the other. */
export function saveInspectorWidth(which: keyof InspectorWidths, pct: number): void {
  if (!valid(pct)) return;
  writeStored(which === 'narrow' ? { narrow: pct } : { expanded: pct });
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

/**
 * The task sidebar's width (%) once the left sidebar goes from `leftBefore`
 * to `leftAfter`, so the centre keeps its width: the room the left one
 * frees goes to the task sidebar, and the room it takes comes from it,
 * within the task sidebar's bounds (the centre absorbs what's left over).
 */
export function handOffWidth({
  inspector,
  leftBefore,
  leftAfter,
  min,
  max,
}: {
  inspector: number;
  leftBefore: number;
  leftAfter: number;
  min: number;
  max: number;
}): number {
  return Math.min(max, Math.max(min, inspector + leftBefore - leftAfter));
}

/*
 * Collapsing the task sidebar keeps the editor (and its unsaved edits)
 * mounted out of sight; going narrow or expanded is a separate act. These
 * two decide the panel's width when one happens while the other holds.
 */

/**
 * The width (%) to ease to as the sidebar goes `expanded` or narrow, or null
 * to leave the panel be: going narrow behind a collapsed sidebar keeps it
 * collapsed (it shows at the narrow width later), while expanding always
 * shows it.
 */
export function widthOnExpandedToggle({
  expanded,
  collapsed,
  widths,
}: {
  expanded: boolean;
  collapsed: boolean;
  widths: InspectorWidths;
}): number | null {
  if (collapsed && !expanded) return null;
  return expanded ? widths.expanded : widths.narrow;
}

/**
 * The width (%) to take as a collapsed sidebar shows again, or null to keep
 * the one the panel came back at (the width it collapsed from). If it went
 * narrow or expanded meanwhile, that width belongs to the other state: take
 * this state's remembered one. A narrow sidebar never comes back wider than
 * `narrowMax` (a layout persisted expanded).
 */
export function widthOnShow({
  expandedAtCollapse,
  expanded,
  restored,
  widths,
  narrowMax,
}: {
  expandedAtCollapse: boolean;
  expanded: boolean;
  restored: number;
  widths: InspectorWidths;
  narrowMax: number;
}): number | null {
  if (expandedAtCollapse !== expanded) return expanded ? widths.expanded : widths.narrow;
  if (!expanded && restored > narrowMax) return widths.narrow;
  return null;
}

/*
 * Narrow ⇄ expanded as one planned motion: the list column keeps its
 * width throughout, so only the panel's edge moves and the editor fades in
 * or out beside the list. Expanding also collapses the left sidebar, its
 * room going to the editor; going narrow gives it back.
 */

/** The task sidebar's padding at its end (px): the narrow column is the
 *  panel less it, and the split's list panel is the column plus the same
 *  gutter before the editor. */
export const SIDEBAR_GUTTER_PX = 8;

/**
 * Where expanding eases to: the remembered expanded width plus the room the
 * left sidebar frees (`freedPx`), never so narrow that the list (`listPx`,
 * the split's list panel, as wide as the narrow panel) passes `listMaxPct`
 * of the split, nor wider than `maxPx`. `listPct`: the list's share of the
 * split there, so it keeps `listPx` (less only where `maxPx` forbids).
 */
export function planExpand({
  groupPx,
  listPx,
  expandedPct,
  freedPx,
  maxPx,
  listMaxPct,
}: {
  groupPx: number;
  listPx: number;
  expandedPct: number;
  freedPx: number;
  maxPx: number;
  listMaxPct: number;
}): { panelPx: number; panelPct: number; listPct: number } {
  const want = (expandedPct / 100) * groupPx + freedPx;
  const floor = (listPx * 100) / listMaxPct + SIDEBAR_GUTTER_PX;
  const panelPx = Math.round(Math.min(maxPx, Math.max(want, floor)));
  const listPct = Math.min(listMaxPct, (listPx / (panelPx - SIDEBAR_GUTTER_PX)) * 100);
  return { panelPx, panelPct: (panelPx / groupPx) * 100, listPct };
}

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

/** Where going narrow eases to (%): as wide as the split's list panel
 *  (`listPx`), so the column keeps its width, within `min`–`max`. */
export function narrowFromList({
  groupPx,
  listPx,
  min,
  max,
}: {
  groupPx: number;
  listPx: number;
  min: number;
  max: number;
}): number {
  return Math.min(max, Math.max(min, (listPx / groupPx) * 100));
}
