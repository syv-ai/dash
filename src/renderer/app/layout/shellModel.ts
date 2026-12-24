import { SHELL_MIN_PX } from '@shared/shellWidth';
import { RAIL_PX } from '@renderer/ui/components';
import { defaultExpandedPct, SIDEBAR_GUTTER_PX } from '@renderer/features/inspector';
import { LEFT_SIDEBAR_DEFAULT_PCT } from '@renderer/features/sidebar';
import { shallowEqual } from '@renderer/platform';

/*
 * The shell's three columns as a pure model. `ShellAsked` is what the person
 * asked for, and only their own acts write it; what shows (`shownShell`) is
 * worked out from it and the window each time. A width that shows is never
 * read back as one asked for: a window too narrow for a sidebar changes
 * nothing that would have to be put back.
 */

/** The centre (the agent's terminal) at its narrowest, in px: what the
 *  window's least width leaves beside both rails. Its header's name and
 *  actions still fit, and the TUI reflows to it. */
export const MAIN_MIN_PX = SHELL_MIN_PX - 2 * RAIL_PX;
/** The app sidebar's widest share of the shell (%). */
export const LEFT_SIDEBAR_MAX_PCT = 28;
/** The task sidebar's least share (%), and the widest it goes narrow to. */
export const INSPECTOR_MIN_PCT = 14;
export const INSPECTOR_NARROW_MAX_PCT = 40;
/** The task sidebar's widest (expanded): wide enough that the centre can go
 *  down to its own floor, MAIN_MIN_PX, beside a review. */
const INSPECTOR_MAX_PCT = 85;
const INSPECTOR_NARROW_DEFAULT_PCT = 26;
/** The split's list column at its widest share (%), as `RightInspector`
 *  bounds it in normal mode (review mode's 60 is looser). */
const LIST_MAX_PCT = 50;

export type ShellSide = 'left' | 'inspector';

/** Widths are shares of the shell (%); null: never set, so the default. */
export interface ShellAsked {
  leftOpen: boolean;
  leftPct: number | null;
  inspectorOpen: boolean;
  narrowPct: number | null;
  /** Without the app sidebar's room, where the editor has it. */
  expandedPct: number | null;
}

export interface ShellState {
  asked: ShellAsked;
  /** The shell's width, px. */
  groupPx: number;
  /** The sidebars' least open widths, px; null: not measured yet. */
  leftMinPx: number;
  inspectorMinPx: number | null;
  /** The width the editor's default columns take, px. */
  editorPx: number;
  /** Whether a task, and with it the task sidebar, shows. */
  task: boolean;
  /** Whether that task's editor shows beside its list. */
  expanded: boolean;
  /** The expanded editor has the app sidebar's room, that one on its rail:
   *  lent by the person's own expand, until they narrow or open the app
   *  sidebar (still asked open), or theirs to keep, the app sidebar closed
   *  beside it. */
  editorHasRoom: boolean;
}

/** Each column's width, px; a sidebar on its rail is `RAIL_PX` wide. */
export interface ShownShell {
  left: number;
  main: number;
  /** Null: no task sidebar. */
  inspector: number | null;
  leftRailed: boolean;
  inspectorRailed: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const toPx = (s: ShellState, pct: number) => (pct / 100) * s.groupPx;
const toPct = (s: ShellState, px: number) => (px / s.groupPx) * 100;
const ask = (s: ShellState, asked: Partial<ShellAsked>): ShellState => ({
  ...s,
  asked: { ...s.asked, ...asked },
});

const inspectorMin = (s: ShellState) => s.inspectorMinPx ?? toPx(s, INSPECTOR_MIN_PCT);

/** A sidebar's least open width, px. */
export const leastPx = (s: ShellState, side: ShellSide) =>
  side === 'left' ? s.leftMinPx : inspectorMin(s);

/** The app sidebar's open width, px, where nothing else needs the room. */
const leftOpenPx = (s: ShellState) =>
  clamp(
    toPx(s, s.asked.leftPct ?? LEFT_SIDEBAR_DEFAULT_PCT),
    s.leftMinPx,
    Math.max(s.leftMinPx, toPx(s, LEFT_SIDEBAR_MAX_PCT)),
  );

/** The room the app sidebar leaves as it goes to its rail, px. */
const leftRoomPx = (s: ShellState) => leftOpenPx(s) - RAIL_PX;
const freedPx = (s: ShellState) => (s.editorHasRoom ? leftRoomPx(s) : 0);

const narrowPx = (s: ShellState) =>
  Math.max(inspectorMin(s), toPx(s, s.asked.narrowPct ?? INSPECTOR_NARROW_DEFAULT_PCT));

/** The expanded width, px, less the app sidebar's room: as the person dragged
 *  it, else one that keeps the list as wide as the narrow column. */
const expandedPx = (s: ShellState) => {
  if (s.asked.expandedPct !== null) return toPx(s, s.asked.expandedPct);
  const planned = defaultExpandedPct({
    groupPx: s.groupPx,
    listPx: narrowPx(s),
    editorPx: s.editorPx,
  });
  const listFloorPx = (narrowPx(s) * 100) / LIST_MAX_PCT + SIDEBAR_GUTTER_PX;
  return Math.max(toPx(s, planned), listFloorPx);
};

const inspectorOpenPx = (s: ShellState) => (s.expanded ? expandedPx(s) + freedPx(s) : narrowPx(s));

/** Whether the columns fit at their least. */
const fits = (s: ShellState, left: boolean, inspector: boolean) =>
  (left ? s.leftMinPx : RAIL_PX) +
    MAIN_MIN_PX +
    (!s.task ? 0 : inspector ? inspectorMin(s) : RAIL_PX) <=
    s.groupPx &&
  // Open, the app sidebar also needs its least within its widest share.
  (!left || s.leftMinPx <= toPx(s, LEFT_SIDEBAR_MAX_PCT));

/** The sidebars that show open: those asked for, as far as the window has
 *  room; the app sidebar goes to its rail first. */
const openSides = (s: ShellState): { left: boolean; inspector: boolean } => {
  const left = s.asked.leftOpen && !s.editorHasRoom;
  const inspector = s.task && s.asked.inspectorOpen;
  if (fits(s, left, inspector)) return { left, inspector };
  return { left: false, inspector: inspector && fits(s, false, true) };
};

/** What shows. The centre takes the rest; short of its least, the task
 *  sidebar gives way first, then the app sidebar, each down to its own least. */
export function shownShell(s: ShellState): ShownShell {
  const open = openSides(s);
  const most = s.groupPx - MAIN_MIN_PX;
  const inspectorLeast = !s.task ? 0 : open.inspector ? inspectorMin(s) : RAIL_PX;
  const left = open.left ? Math.min(leftOpenPx(s), most - inspectorLeast) : RAIL_PX;
  const inspector = open.inspector
    ? clamp(
        inspectorOpenPx(s),
        inspectorLeast,
        Math.max(inspectorLeast, Math.min(toPx(s, INSPECTOR_MAX_PCT), most - left)),
      )
    : inspectorLeast;
  return {
    left,
    main: s.groupPx - left - inspector,
    inspector: s.task ? inspector : null,
    leftRailed: !open.left,
    inspectorRailed: s.task && !open.inspector,
  };
}

/** The list column's share (%) of the expanded split, as wide as the narrow
 *  column where the split has the room; of the split it opens to, while the
 *  sidebar is on its rail. */
export function shownListPct(s: ShellState): number {
  const { inspector, inspectorRailed } = shownShell(s);
  const split = (inspectorRailed ? inspectorOpenPx(s) : (inspector ?? 0)) - SIDEBAR_GUTTER_PX;
  return Math.min(LIST_MAX_PCT, (narrowPx(s) / split) * 100);
}

/** The window's own changes, a view row measured, the editor's font. */
export function situated(
  s: ShellState,
  next: Partial<Pick<ShellState, 'groupPx' | 'leftMinPx' | 'inspectorMinPx' | 'editorPx'>>,
): ShellState {
  const now = { ...s, ...next };
  // The same state where nothing changed: a drag goes on from the one it left.
  return shallowEqual(now, s) ? s : now;
}

/** The app sidebar asked open; it shows once the window has room for it. */
const openLeft = (s: ShellState): ShellState => ({
  ...ask(s, { leftOpen: true }),
  editorHasRoom: false,
});
const openInspector = (s: ShellState): ShellState => ask(s, { inspectorOpen: true });

/** Another task, or none. The app sidebar is the app's, and stays as it was; a
 *  task sidebar the person hid shows again for a task whose editor is open, as
 *  they may be reading code in one task and not in another. `listFolded`: the
 *  list rests on its rail beside the editor left, and for a narrow task the
 *  whole sidebar rests on its own. */
export function switched(
  s: ShellState,
  to: { task: boolean; expanded: boolean },
  { listFolded = false }: { listFolded?: boolean } = {},
): ShellState {
  if (to.expanded && !s.expanded) return { ...openInspector(s), ...to };
  if (to.task && !to.expanded && listFolded) return { ...ask(s, { inspectorOpen: false }), ...to };
  return { ...s, ...to };
}

/** ⌘B. Beside an open editor the room is the editor's, to give or to take:
 *  the centre keeps its width. */
export function leftToggled(s: ShellState): ShellState {
  const { leftRailed, inspectorRailed } = shownShell(s);
  if (leftRailed) return openLeft(s);
  return {
    ...ask(s, { leftOpen: false }),
    editorHasRoom: s.task && s.expanded && !inspectorRailed,
  };
}

/** Hide or show the task sidebar, in the mode it is in. */
export const inspectorToggled = (s: ShellState): ShellState =>
  shownShell(s).inspectorRailed ? openInspector(s) : ask(s, { inspectorOpen: false });

/** The person opened the editor: it takes the app sidebar's room. */
export const expanded = (s: ShellState): ShellState => ({
  ...openInspector(s),
  expanded: true,
  editorHasRoom: s.asked.leftOpen || s.editorHasRoom,
});

/**
 * The person closed the editor or went narrow; the app sidebar comes back.
 * `listFolded`: beside a column on its rail, the sidebar goes to its own.
 * `listPct`: the share of the shell the person dragged the list column to,
 * which the narrow column keeps.
 */
export function narrowed(
  s: ShellState,
  { listFolded = false, listPct }: { listFolded?: boolean; listPct?: number } = {},
): ShellState {
  const next = {
    ...s,
    expanded: false,
    // Closed by the person, the app sidebar stays so: the next expand finds
    // the editor's width again.
    editorHasRoom: s.editorHasRoom && !s.asked.leftOpen,
  };
  if (listFolded) return ask(next, { inspectorOpen: false });
  if (listPct === undefined) return next;
  return ask(next, { narrowPct: clamp(listPct, INSPECTOR_MIN_PCT, INSPECTOR_NARROW_MAX_PCT) });
}

/** A click on the task sidebar's rail: narrow, whatever it was hidden as. */
export const shownNarrow = (s: ShellState): ShellState =>
  openInspector(s.expanded ? narrowed(s) : s);

/**
 * A handle dragged, or moved by a key, to where its sidebar would be `px`
 * wide. Under halfway from the rail to its least the sidebar goes to its rail
 * and keeps its width. Reckoned from the state the drag began in, so one
 * cancelled is that state.
 */
export function dragged(s: ShellState, side: ShellSide, px: number): ShellState {
  const shown = shownShell(s);
  const least = leastPx(s, side);
  const railed = side === 'left' ? shown.leftRailed : shown.inspectorRailed;
  const now = side === 'left' ? shown.left : shown.inspector;
  if (now === null || Math.abs(px - now) < 0.5) return s;
  if (px < (RAIL_PX + least) / 2) {
    if (railed) return s;
    return ask(s, side === 'left' ? { leftOpen: false } : { inspectorOpen: false });
  }
  const open = railed ? (side === 'left' ? openLeft(s) : openInspector(s)) : s;
  const beside = shownShell(open);
  // No room for it.
  if (side === 'left' ? beside.leftRailed : beside.inspectorRailed) return s;
  const most = s.groupPx - MAIN_MIN_PX;
  if (side === 'left') {
    const inspectorLeast = !s.task ? 0 : beside.inspectorRailed ? RAIL_PX : inspectorMin(s);
    const max = Math.min(toPx(s, LEFT_SIDEBAR_MAX_PCT), most - inspectorLeast);
    return ask(open, { leftPct: toPct(s, clamp(px, least, max)) });
  }
  const max = Math.min(toPx(s, INSPECTOR_MAX_PCT), most - beside.left);
  const width = clamp(px, least, max);
  return ask(
    open,
    s.expanded ? { expandedPct: toPct(s, width - freedPx(open)) } : { narrowPct: toPct(s, width) },
  );
}

/** The width a handle gives its sidebar as far out as it goes, px. */
export const mostPx = (s: ShellState, side: ShellSide): number =>
  shownShell(dragged(s, side, s.groupPx))[side] ?? 0;

/** A handle double-clicked: its sidebar at its default width, open. */
export const reset = (s: ShellState, side: ShellSide): ShellState =>
  side === 'left'
    ? ask(openLeft(s), { leftPct: null })
    : ask(openInspector(s), s.expanded ? { expandedPct: null } : { narrowPct: null });
