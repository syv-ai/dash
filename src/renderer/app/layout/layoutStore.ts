import { create } from 'zustand';
import { flushSync } from 'react-dom';
import type {
  GroupImperativeHandle,
  PanelImperativeHandle,
  PanelReport,
} from '@renderer/ui/primitives';
import { RAIL_PX } from '@renderer/ui/components';
import { type Held, type PanelExtent, whenFramesSettle } from '@renderer/lib';
import {
  defaultExpandedPct,
  handOffWidth,
  loadInspectorWidths,
  narrowFromList,
  planExpand,
  saveInspectorWidth,
  setShellDrawerAnimating,
  SIDEBAR_GUTTER_PX,
  type SidebarMotion,
  storedExpandedWidth,
  viewRowMinPx,
  widthOnExpandedToggle,
  widthOnShow,
} from '@renderer/features/inspector';
import {
  LEFT_SIDEBAR_DEFAULT_PCT,
  LEFT_SIDEBAR_MIN_PX,
  leftSidebarMinPx,
  loadSidebarWidth,
  saveSidebarWidth,
} from '@renderer/features/sidebar';
import {
  EDITOR_DEFAULT_COLUMNS,
  mayCloseEditor,
  pendingShow,
  putShownOnScreen,
  useEditors,
  useEditorTabs,
  useListFold,
} from '@renderer/features/editor';
import { anyOf, clock, onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { createLeftWidth, leftOpenPx } from './leftWidth';
import { createPlannedMotion, type MotionPlan, type MotionState } from './plannedMotion';
import { MAIN_MIN_PX } from './shellFit';
import { createShellFitter, type InspectorAsk } from './shellFitter';

/*
 * The shell's layout: its three panels (the app sidebar, the centre, the task
 * sidebar) and the task sidebar's terminal drawer, their least widths, and
 * the planned motion every move of theirs takes. The panels' imperative
 * handles live here, so what moves them (a key binding, a click, the active
 * task's editor expanding) is an action anyone can call, not a callback a
 * view registers. The state is a zustand store; the actions sit beside it
 * (zustand's "no store actions" practice), as they hold the handles. Narrow ⇄
 * expanded follows the active task's editor, which `layoutModule` watches.
 */

/** The task sidebar's least share (%), and the widest it opens at narrow. */
export const INSPECTOR_MIN_PCT = 14;
const INSPECTOR_NARROW_MAX_PCT = 40;
/** The task sidebar's widest (expanded): wide enough that the centre can go
 *  down to its own floor, MAIN_MIN_PX, beside a review. */
export const INSPECTOR_MAX_PCT = 85;
/** The shell's two resize handles and rounding, in px: what an expanding
 *  task sidebar leaves beside the centre's MAIN_MIN_PX. */
const SHELL_SLACK_PX = 8;
/** The split's list column at its widest share (%), as `RightInspector`
 *  bounds it in normal mode (review mode's 60 is looser). */
const LIST_MAX_PCT = 50;
/** The most a show opening the terminal waits for its held layout to lay
 *  out before it opens the drawer. */
const SHOW_LAYOUT_WAIT_MS = 250;

/** What the layout needs from the browser-only parts of the app. */
export interface LayoutDeps {
  /** Hand the keyboard to a pane (the focus tracker's `to`). */
  focusPane(id: string): void;
  /** Hand the keyboard on if it rests on nothing (the focus tracker's `heal`). */
  healFocus(): void;
  /** Hand the keyboard to the tab the task's terminal drawer shows. */
  focusDrawer(taskId: string): void;
  /** Open the terminal drawer to the size it had (`expandShellDrawer`). */
  expandShellDrawer(drawer: PanelImperativeHandle): void;
  /** Load the editor's chunk (once). */
  loadEditor(): Promise<unknown>;
  /** The width (px) an editor needs for `columns` of text, in its own font. */
  editorWidthPx(columns: number): number;
}

const NO_DEPS: LayoutDeps = {
  focusPane: () => {},
  healFocus: () => {},
  focusDrawer: () => {},
  expandShellDrawer: () => {},
  loadEditor: () => Promise.resolve(),
  editorWidthPx: () => 0,
};

export interface LayoutState {
  expanded: boolean;
  /** The task sidebar's planned motion, if it holds its content (see
   *  `SidebarMotion`); `leftHold`: the left sidebar's, while it eases;
   *  `motionPhase`: where any planned motion is. */
  motion: SidebarMotion | null;
  leftHold: Held | null;
  motionPhase: SidebarMotion['phase'] | null;
  /** The panels' `animate` flags: set as a move starts, cleared once eased. */
  sidebarAnimating: boolean;
  taskSidebarAnimating: boolean;
  /** The view tabs' least width (px), once measured. */
  sidebarTabsPx: number | undefined;
  inspectorTabsPx: number | undefined;
  /** The list column's share of the split (%) an expanded landing planned,
   *  as wide as the narrow column was: a landing has no motion to carry it
   *  (`SidebarMotion.listPct`). One-shot, as a motion's is: null once the
   *  column has taken it or the person set another, the next plan runs, or
   *  the task sidebar goes. */
  landedListPct: number | null;
}

/** The app sidebar's least width: its view row's, once measured, never
 *  under its floor. Narrower, it snaps to its rail. */
export const sidebarMinSize = (s: LayoutState): number =>
  s.sidebarTabsPx === undefined ? LEFT_SIDEBAR_MIN_PX : leftSidebarMinPx(s.sidebarTabsPx);

/** The task sidebar's least width: its view row's once measured (its tabs'
 *  labels in full), its floor share until then. */
export const inspectorMinSize = (s: LayoutState): number | string =>
  s.inspectorTabsPx === undefined ? `${INSPECTOR_MIN_PCT}%` : viewRowMinPx(s.inspectorTabsPx);

/** Whether the active task's editor shows expanded. */
export function selectExpanded(
  projects: Parameters<typeof selectActiveTask>[0],
  editors: ReturnType<typeof useEditors.getState>,
): boolean {
  const task = selectActiveTask(projects);
  const editor = task ? editors.byCwd[task.path] : undefined;
  return !!editor && !editor.hidden;
}

/** The shell's panels' shares (%), by panel id. */
type ShellLayout = Record<string, number>;

/** A ref the panels and frames fill in (`panelRef`, `bodyRef`). */
interface Slot<T> {
  current: T | null;
}

const groupWidthOf = (el: Element | null | undefined): number | undefined =>
  el?.closest('[data-slot="resizable-panel-group"]')?.clientWidth;

/** A panel's width (px) in its layout. Its `inPixels` is its element's
 *  width, which lags the layout until the next render: mid-ease, and as a
 *  set of panels mounts, when it still shows the layout the library restored. */
const laidOutPx = (panel: PanelImperativeHandle, groupPx: number): number =>
  (panel.getSize().asPercentage / 100) * groupPx;

/** Who asked for a narrow ⇄ expanded plan: the person's own move, a switch
 *  between tasks, or the task sidebar's mount (a task opened from the
 *  project page). */
type PlanFrom = 'person' | 'switch' | 'mount';

const INITIAL: LayoutState = {
  expanded: false,
  motion: null,
  leftHold: null,
  motionPhase: null,
  sidebarAnimating: false,
  taskSidebarAnimating: false,
  sidebarTabsPx: undefined,
  inspectorTabsPx: undefined,
  landedListPct: null,
};

/** A layout: its store, its actions, the refs its panels fill in and the
 *  module that watches the editor. One per app; tests make their own. */
export function createLayout() {
  const useLayout = create<LayoutState>(() => INITIAL);
  const set = useLayout.setState;
  const get = useLayout.getState;
  let deps: LayoutDeps = NO_DEPS;

  // Whether Dash is asking the library for a layout right now. The library
  // says of a report only whether a drag or a key made it, which a double-click
  // on a handle, the person's too, is not. So every ask of Dash's goes through
  // these handles, wrapped as they arrive; the library reports an ask within it.
  let dashAsks = false;
  const asDash =
    <A extends unknown[], R>(ask: (...args: A) => R) =>
    (...args: A): R => {
      dashAsks = true;
      try {
        return ask(...args);
      } finally {
        dashAsks = false;
      }
    };
  // One per handle: React's strict mode detaches a panel's ref and attaches the
  // same handle again as it mounts, and what was planned on it still holds.
  const dashPanels = new WeakMap<PanelImperativeHandle, PanelImperativeHandle>();
  // The library fills a handle's methods in after it hands it over, so they are read per call.
  const dashPanel = (handle: PanelImperativeHandle): PanelImperativeHandle => {
    const known = dashPanels.get(handle);
    if (known) return known;
    const panel: PanelImperativeHandle = {
      getSize: () => handle.getSize(),
      isCollapsed: () => handle.isCollapsed(),
      collapse: asDash(() => handle.collapse()),
      expand: asDash(() => handle.expand()),
      resize: asDash((size) => handle.resize(size)),
    };
    dashPanels.set(handle, panel);
    return panel;
  };
  const dashGroup = (handle: GroupImperativeHandle): GroupImperativeHandle => ({
    getLayout: () => handle.getLayout(),
    setLayout: asDash((next) => handle.setLayout(next)),
  });

  const shellGroup: Slot<GroupImperativeHandle> = { current: null };
  let sidebar: PanelImperativeHandle | null = null;
  const sidebarPanel: Slot<PanelImperativeHandle> = {
    get current() {
      return sidebar;
    },
    set current(handle) {
      sidebar = handle && dashPanel(handle);
    },
  };
  const shellDrawerPanel: Slot<PanelImperativeHandle> = { current: null };
  const sidebarBody: Slot<HTMLDivElement> = { current: null };
  const inspectorBody: Slot<HTMLDivElement> = { current: null };
  let inspector: PanelImperativeHandle | null = null;

  // While expanding collapsed the left sidebar: the room it freed (%
  // of the shell), given back as the sidebar goes narrow. Null once the user
  // toggles the left sidebar themselves. A narrow ⇄ expanded plan writes it in
  // its move, never as it is planned: a plan cancelled before its move leaves
  // the left sidebar lent.
  let leftFreedByExpand: number | null = null;
  // Whether the width the task sidebar comes back at is the expanded one
  // (set however it collapsed).
  let expandedAtCollapse = false;
  // The width (%) the panel had when the user last hid it: showing goes back
  // to it (the library's own is out of reach, and the motion holds the
  // content at it before the panel opens).
  let shownPct: number | null = null;
  // `closeEditor`'s editor, closed once it has gone narrow.
  let pendingClose: string | null = null;
  // A change of `expanded` that came before the task sidebar's panel
  // mounted (a task selected from the project page): planned once it has.
  let planOnMount = false;
  // Cancels the running narrow ⇄ expanded plan; true if its move hadn't run.
  let cancelExpandPlan: () => boolean = () => false;
  // Whether the left sidebar was on its rail as the task sidebar was about
  // to mount or unmount: read before React renders, as the panel library
  // then lays the new set of panels out as that set last was, from a cache
  // per set it gives no way to set or clear. Taken by the mount or unmount;
  // null while no set change waits for a render.
  let leftCollapsedBeforeSet: boolean | null = null;

  // A task is selected and its list is still to load (a launch).
  const awaitsTask = () => {
    const projects = useProjects.getState();
    return projects.activeTaskId !== null && selectActiveTask(projects) === null;
  };

  // The app sidebar's one width (`leftWidth`), read from storage at init.
  let leftWidth = createLeftWidth(null);
  const leftKeptPct = () => leftWidth.keptPct() ?? LEFT_SIDEBAR_DEFAULT_PCT;
  const leftOpenPct = () => {
    const left = sidebarPanel.current;
    const now = left && !left.isCollapsed() ? left.getSize().asPercentage : null;
    return now !== null && leftWidth.midDrag(now) ? now : leftKeptPct();
  };

  /** The sidebars' least widths, px, in a shell `groupPx` wide. */
  const shellMins = (groupPx: number) => {
    const inspectorMin = inspectorMinSize(get());
    return {
      leftMinPx: sidebarMinSize(get()),
      inspectorMinPx:
        typeof inspectorMin === 'number'
          ? inspectorMin
          : (parseFloat(inspectorMin) / 100) * groupPx,
    };
  };

  /**
   * The app sidebar open at its kept width, the centre giving the room, then
   * the task sidebar. Not the library's `expand()`: that opens at the width
   * its last `collapse()` saw in this set of panels, or at its least where a
   * drag, a fit or a restored layout put it on its rail.
   */
  const openLeft = () => {
    const left = sidebarPanel.current;
    const group = shellGroup.current;
    if (!left || !group) return;
    // The shell fills the window.
    const groupPx = window.innerWidth;
    // The layout, as the panels' elements lag it until the next render.
    const at = group.getLayout();
    const laidOut = (id: string) => ((at[id] ?? 0) / 100) * groupPx;
    const nowPx = laidOut('sidebar');
    const px = leftOpenPx({
      keptPct: leftKeptPct(),
      nowPx,
      centrePx: laidOut('main'),
      inspectorPx: inspector && !inspector.isCollapsed() ? laidOut('changes') : null,
      room: { groupPx, ...shellMins(groupPx) },
    });
    if (!left.isCollapsed() && Math.abs(nowPx - px) <= 0.5) return;
    // As a share: the window's width is rounded, and px of it would come back
    // from the library as another share, a little further off each time.
    left.resize(`${(px / groupPx) * 100}%`);
  };

  /** The room (%) the left sidebar lent an earlier expand and still lends:
   *  every task's expanded layout counts it. */
  const lentPct = () =>
    leftFreedByExpand !== null && sidebarPanel.current?.isCollapsed() ? leftFreedByExpand : 0;

  /** The task sidebar expanded in a shell `groupPx` wide, beside a left
   *  sidebar `leftPx` wide: the person's width, else room for the editor's
   *  default columns, and the room the left one freed. */
  const expansion = ({
    groupPx,
    listPx,
    freedPct,
    leftPx,
  }: {
    groupPx: number;
    listPx: number;
    freedPct: number;
    leftPx: number;
  }) =>
    planExpand({
      groupPx,
      listPx,
      expandedPct:
        storedExpandedWidth() ??
        defaultExpandedPct({
          groupPx,
          listPx,
          editorPx: deps.editorWidthPx(EDITOR_DEFAULT_COLUMNS),
        }),
      freedPx: (freedPct / 100) * groupPx,
      maxPx: Math.min(
        (INSPECTOR_MAX_PCT / 100) * groupPx,
        groupPx - leftPx - MAIN_MIN_PX - SHELL_SLACK_PX,
      ),
      listMaxPct: LIST_MAX_PCT,
    });

  // The sidebars to the window's width (`shellFitter`).
  const fitter = createShellFitter({
    group: () => shellGroup.current,
    left: () => sidebarPanel.current,
    inspector: () => inspector,
    mins: shellMins,
    leftOpenPct,
    inspectorOwedPct: (asked, groupPx) => {
      const { expanded } = get();
      if (asked?.expanded === expanded) return asked.pct;
      const { narrow } = loadInspectorWidths();
      if (!expanded) return narrow;
      const listPx = (narrow / 100) * groupPx;
      return expansion({ groupPx, listPx, freedPct: lentPct(), leftPx: RAIL_PX }).panelPct;
    },
    busy: () => {
      const { motionPhase, sidebarAnimating, taskSidebarAnimating } = get();
      return !!motionPhase || sidebarAnimating || taskSidebarAnimating;
    },
    awaitsTask,
  });

  /** Every width Dash asks of the task sidebar, which the fitter notes: a
   *  narrow window may not have the room to show it. `capped`: the window's
   *  room made the width, so there is no ask to come back to. The last one goes
   *  too: it may count room the app sidebar has taken back since. */
  const resizeInspector = (ask: InspectorAsk, capped = false) => {
    fitter.inspectorAsked(capped ? null : ask);
    inspector?.resize(`${ask.pct}%`);
  };

  // The left sidebar's extent: its end layout, not its eased element.
  const measureLeft = (): PanelExtent | null => {
    const panel = sidebarPanel.current;
    const groupPx = groupWidthOf(sidebarBody.current);
    if (!panel || !groupPx) return null;
    return {
      px: laidOutPx(panel, groupPx),
      collapsed: panel.isCollapsed(),
    };
  };
  const motion = createPlannedMotion({
    measureLeft,
    onState: (state: MotionState | null) =>
      set({
        motionPhase: state?.phase ?? null,
        motion: state?.hold ? { ...state.hold, phase: state.phase } : null,
        leftHold: state?.left ?? null,
      }),
    animate: ({ taskSidebar, sidebar }) =>
      set({
        ...(taskSidebar !== undefined && { taskSidebarAnimating: taskSidebar }),
        ...(sidebar !== undefined && { sidebarAnimating: sidebar }),
      }),
  });
  const runMotion = (plan: MotionPlan) => motion.run(plan);
  const releaseLandedList = () => {
    if (get().landedListPct !== null) set({ landedListPct: null });
  };
  const inspectorGroupPx = () => groupWidthOf(inspectorBody.current) ?? window.innerWidth;
  /** The split's list panel's width (px): none without a split, nor folded,
   *  when the panel is at its rail. */
  const splitListPx = (): number | undefined => {
    if (useListFold.getState().listFolded) return undefined;
    const list = inspectorBody.current?.querySelector('[data-panel][id="list"]');
    return list?.getBoundingClientRect().width || undefined;
  };
  // Cancelled on teardown, so a clear can't land on the next init's store.
  const pendingClears = new Set<() => void>();
  const clearAnimating = (flag: 'sidebarAnimating' | 'taskSidebarAnimating', ms: number) => {
    const cancel = clock.after(ms, () => {
      pendingClears.delete(cancel);
      set({ [flag]: false });
      // A resize during the ease was left to its end.
      fitter.schedule();
    });
    pendingClears.add(cancel);
  };

  // Hide ⇄ show is the planned motion too: hiding, the content stays,
  // clipped by the closing panel, until it has closed; showing, it is there at
  // the width the panel opens to before it opens. `restoreLeft`: the left
  // sidebar comes back in the same ease; `withTerminal`: the drawer opens in the
  // held layout, before the ease, and its terminal takes the keyboard after.
  const showInspector = (restoreLeft: boolean, withTerminal = false) => {
    const panel = inspector;
    if (!panel?.isCollapsed()) return;
    const groupPx = inspectorGroupPx();
    const { expanded } = get();
    const widths = loadInspectorWidths();
    const restored = shownPct ?? (expanded ? widths.expanded : widths.narrow);
    const pct =
      widthOnShow({
        expandedAtCollapse,
        expanded,
        restored,
        widths,
        narrowMax: INSPECTOR_NARROW_MAX_PCT,
      }) ?? restored;
    // A switch finishes the show before React swaps the task in: the
    // terminal it focuses would be the outgoing task's.
    const taskId = useProjects.getState().activeTaskId;
    runMotion({
      hold: { width: Math.round((groupPx * pct) / 100), to: 'shown' },
      // Once the held layout has laid out: the drawer's group, hidden
      // behind the rail till now, has its height to open in.
      ready: withTerminal
        ? (go) =>
            whenFramesSettle(() => {
              const drawer = shellDrawerPanel.current;
              if (drawer?.isCollapsed()) deps.expandShellDrawer(drawer);
              go();
            }, SHOW_LAYOUT_WAIT_MS)
        : undefined,
      movesLeft: restoreLeft,
      // The library clamps the width (its bounds, the centre's least).
      move: () => {
        if (inspector !== panel) return;
        if (restoreLeft) openLeft();
        resizeInspector({ pct, expanded });
        return Math.round((groupPx * panel.getSize().asPercentage) / 100);
      },
      done: withTerminal
        ? () => {
            if (taskId && useProjects.getState().activeTaskId === taskId) deps.focusDrawer(taskId);
          }
        : undefined,
    });
  };

  // A `pendingClose` editor shown again (expanded) stays open.
  const settleClose = () => {
    const cwd = pendingClose;
    pendingClose = null;
    if (cwd && useEditors.getState().byCwd[cwd]?.hidden) useEditors.getState().close(cwd);
  };

  // One panel, resized between its remembered narrow and expanded widths:
  // swapping panels re-registers them, and the width jumps.
  //
  // Planned so nothing arrives mid-ease: the sidebar takes
  // its expanded layout first (the editor mounted but clear), held at the
  // expanded width and clipped by the panel, its list as wide as the narrow
  // column was, so only the panel's edge moves. Expanding collapses the left
  // sidebar in the same ease; going narrow gives it back unless the user has
  // toggled it since. Going narrow, the split holds until the ease ends.
  //
  // Planned before React renders the change: the held layout lands in the same
  // render (the editor never shows for a frame before it clears), and going
  // narrow measures the split's list while it is still there.
  //
  // A task switch, or a task arriving from the project page (a mount), lands
  // at once: switching is frequent, and an ease per switch is a lot of
  // movement and a relayout of the terminal and editor on every frame. No
  // hold, and going narrow measures no list (it would be the outgoing
  // task's). The user's own moves keep the motion. A landing never moves the
  // left sidebar: it is the app's, not the task's, so it looks the same
  // whichever task is open; only the user's own expand lends it and their
  // own narrowing gives it back.
  //
  // At a mount the panel holds the layout the library restored for the new
  // set of panels, not one being left: the plan keeps none of it.
  const planExpanded = (expanded: boolean, from: PlanFrom) => {
    const lands = from !== 'person';
    const mounted = from === 'mount';
    // A plan dropped before its move leaves the panel at the width of the
    // layout it was leaving, which is this plan's own: not the one to keep.
    const unmoved = cancelExpandPlan();
    cancelExpandPlan = () => false;
    releaseLandedList();
    const panel = inspector;
    const left = sidebarPanel.current;
    // No task: its sidebar unmounts with this render; nothing to plan on it. A
    // move still owed (the app sidebar's own toggle) lands while it can.
    if (!useProjects.getState().activeTaskId) {
      motion.finish();
      return;
    }
    if (!panel || !left) return;
    const collapsed = panel.isCollapsed();
    const groupPx = inspectorGroupPx();
    const widths = loadInspectorWidths();
    // Expanding collapses the left sidebar; going narrow restores it if
    // expanding did.
    const lent = lentPct();
    const collapseLeft = !lands && expanded && !left.isCollapsed();
    const restoreLeft = !lands && !expanded && lent > 0;
    const freedPct = collapseLeft ? left.getSize().asPercentage - (RAIL_PX / groupPx) * 100 : lent;
    if (!collapsed && !unmoved && !mounted) {
      // The expanded width is kept without the room the left sidebar lent it.
      saveInspectorWidth(
        expanded ? 'narrow' : 'expanded',
        panel.getSize().asPercentage - (expanded ? 0 : lent),
      );
    }
    // The user's own narrowing ends the loan, in its move.
    const returnLeft = () => {
      if (lands) return;
      leftFreedByExpand = null;
      if (restoreLeft) openLeft();
    };
    if (!expanded && !collapsed && useListFold.getState().listFolded) {
      // The column rests on its rail beside the editor: closing the editor
      // leaves the sidebar on its rail, not opened narrow. The split holds
      // through the ease (the column stays folded at the edge), and the next
      // show opens at the narrow width.
      shownPct = widths.narrow;
      const rail = () => {
        if (inspector !== panel) return;
        panel.collapse();
        returnLeft();
      };
      const done = () => {
        useListFold.getState().setListFolded(false);
        settleClose();
      };
      if (lands) {
        motion.land({ move: rail, done });
        return;
      }
      cancelExpandPlan = runMotion({
        hold: { width: Math.round(panel.getSize().inPixels), to: 'narrow' },
        movesLeft: restoreLeft,
        move: rail,
        done,
      });
      return;
    }
    let width = widthOnExpandedToggle({ expanded, collapsed, widths });
    let capped = false;
    let listPct: number | undefined;
    if (width !== null && expanded) {
      // The narrow column's width, which the split's list keeps. Unmoved, the
      // panel is still expanded, and the split's own list has the width; on a
      // landing that list is the outgoing task's.
      const narrowPx = (widths.narrow / 100) * groupPx;
      let listPx = panel.getSize().inPixels;
      if (collapsed || mounted) listPx = narrowPx;
      else if (unmoved) listPx = (lands ? undefined : splitListPx()) ?? narrowPx;
      const leftAfterPx = collapseLeft ? RAIL_PX : laidOutPx(left, groupPx);
      const plan = expansion({ groupPx, listPx, freedPct, leftPx: leftAfterPx });
      width = plan.panelPct;
      capped = plan.capped;
      listPct = plan.listPct;
    } else if (width !== null && !lands) {
      // The list panel, which the narrow column keeps.
      const listPx = splitListPx();
      if (listPx) {
        width = narrowFromList({
          groupPx,
          listPx,
          min: INSPECTOR_MIN_PCT,
          max: INSPECTOR_NARROW_MAX_PCT,
        });
        // The split holds till the ease ends, its list where it was.
        listPct = (listPx / (panel.getSize().inPixels - SIDEBAR_GUTTER_PX)) * 100;
      }
    }
    // A close superseded mid-ease (a switch to an expanded task) still
    // closes; an editor expanded again isn't hidden, so it stays.
    if (expanded) settleClose();
    if (width === null) {
      // Narrow behind a collapsed task sidebar: the left sidebar comes back
      // on its own, through the planned motion so its content fades in at
      // its width (`leftHold`).
      if (lands) {
        motion.land({ move: returnLeft, done: settleClose });
        return;
      }
      motion.stop();
      settleClose();
      if (restoreLeft) cancelExpandPlan = runMotion({ movesLeft: true, move: returnLeft });
      else returnLeft();
      return;
    }
    const targetWidth = width;
    // Room is freed before it is taken, so the centre's minimum never clamps
    // a panel mid-plan. A panel unmounted meanwhile is left be.
    const move = () => {
      if (inspector !== panel) return;
      if (collapseLeft) {
        left.collapse();
        leftFreedByExpand = freedPct;
      }
      resizeInspector({ pct: targetWidth, expanded }, capped);
      if (!expanded) returnLeft();
    };
    if (lands) {
      if (expanded && listPct !== undefined) set({ landedListPct: listPct });
      motion.land({ move, done: settleClose });
      return;
    }
    // The expanded width: where expanding goes, where narrowing comes from.
    const heldPx = Math.round(Math.max(panel.getSize().inPixels, (groupPx * targetWidth) / 100));
    cancelExpandPlan = runMotion({
      hold: { width: heldPx, to: expanded ? 'expanded' : 'narrow', listPct },
      // An editor opening for the first time is waited for (its chunk), so
      // Monaco's start-up lands before the ease, not in it.
      ready: expanded
        ? (go) => {
            let off = false;
            // A chunk that fails to load eases anyway (its boundary says so).
            const run = () => !off && go();
            void deps.loadEditor().then(run, run);
            return () => {
              off = true;
            };
          }
        : undefined,
      movesLeft: collapseLeft || restoreLeft,
      move,
      done: settleClose,
    });
  };

  const selectShown = () => ({
    expanded: selectExpanded(useProjects.getState(), useEditors.getState()),
    taskId: useProjects.getState().activeTaskId,
  });

  /** A new `expanded`, as the active task or its editor changes. */
  const shownChanged = (
    next: ReturnType<typeof selectShown>,
    prev: ReturnType<typeof selectShown> | undefined,
  ) => {
    const { expanded, taskId } = next;
    const switched = !!prev?.taskId && !!taskId && prev.taskId !== taskId;
    if (expanded === prev?.expanded) {
      // A switch mid-way through the user's own move keeps that move's
      // layout, landed now: the next task's sidebar never mounts inside the
      // last one's hold. Leaving the task lands it too, while its sidebar is
      // still mounted: the unmount drops what a motion owes, the app
      // sidebar's return among it.
      if (switched || !taskId) motion.finish();
      return;
    }
    set({ expanded });
    // No task sidebar yet: one mounts with this render if a task is active,
    // and plans then (`inspectorPanel`).
    planOnMount = !inspector && !!taskId;
    planExpanded(expanded, switched ? 'switch' : 'person');
  };

  /**
   * The left sidebar as a set of the shell's panels mounts: where it was, on
   * its rail (`collapsed`; null: as the library restored it) or open at its
   * kept width. Navigation never moves it (it is the app's); only the
   * person's own acts do, and the library's saved layout for the new set,
   * with a width of its own, is none. Its own collapse and expand reactions
   * never see the library's layout: the library reports a panel's resize only
   * from its ResizeObserver, in the frame's rendering step; it lays the set
   * out in the group's layout effect and this runs in a microtask of the same
   * task, so they see only the final width.
   */
  const keepLeftAcrossSet = (collapsed: boolean | null) => {
    const left = sidebarPanel.current;
    if (!left) return;
    if (collapsed ?? left.isCollapsed()) left.collapse();
    else openLeft();
  };

  const actions = {
    setSidebarTabsPx: (px: number) => set({ sidebarTabsPx: px }),
    setInspectorTabsPx: (px: number) => set({ inspectorTabsPx: px }),
    /** The list column took the landing's share, or the person set another. */
    releaseLandedList,

    /**
     * ⌘B and the left sidebar's own toggle, through the planned motion:
     * the left sidebar's content is held at its width and faded (`leftHold`).
     * With the task sidebar expanded, the room the left sidebar frees or takes
     * is the task sidebar's: the centre keeps its width.
     */
    toggleSidebar() {
      if (!sidebarPanel.current) return;
      // The user's call now: going narrow leaves the left sidebar as it is.
      leftFreedByExpand = null;
      fitter.release('left');
      runMotion({
        movesLeft: true,
        move: () => {
          const panel = sidebarPanel.current;
          if (!panel) return;
          const handOff = get().expanded && !!inspector && !inspector.isCollapsed();
          const leftBefore = panel.getSize().asPercentage;
          const inspectorBefore = inspector?.getSize().asPercentage ?? 0;
          if (panel.isCollapsed()) openLeft();
          else panel.collapse();
          if (!handOff || !inspector) return;
          const pct = handOffWidth({
            inspector: inspectorBefore,
            leftBefore,
            leftAfter: panel.getSize().asPercentage,
            min: INSPECTOR_MIN_PCT,
            max: INSPECTOR_MAX_PCT,
          });
          resizeInspector({ pct, expanded: true });
        },
      });
    },

    /** ⌘⌥B and the Hide/Show controls: the sidebar's column to its rail and
     *  back. Beside an open editor only the column folds (`useListFold`), the
     *  editor staying; narrow, the panel collapses and hands the keyboard
     *  back to the task's Claude Code TUI. */
    toggleInspector() {
      const panel = inspector;
      if (!panel) return;
      fitter.release('inspector');
      if (panel.isCollapsed()) {
        showInspector(false);
        return;
      }
      if (get().expanded) {
        const fold = useListFold.getState();
        fold.setListFolded(!fold.listFolded);
        return;
      }
      shownPct = panel.getSize().asPercentage;
      saveInspectorWidth(get().expanded ? 'expanded' : 'narrow', panel.getSize().asPercentage);
      const hadFocus = inspectorBody.current?.contains(document.activeElement) ?? false;
      runMotion({
        hold: { width: Math.round(panel.getSize().inPixels), to: 'hidden' },
        move: () => void (inspector === panel && panel.collapse()),
      });
      // The sidebar's panes leave with it: the keyboard goes to the agent.
      if (hadFocus) requestAnimationFrame(() => deps.focusPane('agent'));
    },

    /**
     * The rail's clicks show the sidebar narrow (`terminal`: its drawer opened).
     * Hidden expanded, it goes narrow behind the rail first (committed at once,
     * so the show plans from the narrow layout); a left sidebar expanding
     * collapsed comes back in the show's ease, not on its own.
     */
    showInspectorNarrow({ terminal }: { terminal: boolean }) {
      if (!inspector?.isCollapsed()) return;
      fitter.release('inspector');
      const wasExpanded = get().expanded;
      const restoreLeft =
        wasExpanded && leftFreedByExpand !== null && !!sidebarPanel.current?.isCollapsed();
      if (wasExpanded) {
        // Restored below, by the show.
        leftFreedByExpand = null;
        flushSync(actions.narrowEditor);
      }
      showInspector(restoreLeft, terminal);
    },

    /** An ask to show something in the task sidebar (a PR, the task's
     *  memory): narrow if it rests on its rail. Mid-motion (hiding, say), the
     *  motion is left to finish. */
    showNarrowIfRailed() {
      if (!get().motion) actions.showInspectorNarrow({ terminal: false });
    },

    /** Open or close the task's terminal drawer; reads the panel, not the
     *  setting, so it can't go stale. */
    toggleShellDrawer() {
      const panel = shellDrawerPanel.current;
      if (!panel) return;
      setShellDrawerAnimating(true);
      if (panel.isCollapsed()) panel.expand();
      else panel.collapse();
    },

    /** The task's terminal drawer open: a railed sidebar shows narrow with it, as the rail's Terminal does. */
    showShellDrawer() {
      if (inspector?.isCollapsed()) {
        actions.showInspectorNarrow({ terminal: true });
        return;
      }
      const drawer = shellDrawerPanel.current;
      if (drawer?.isCollapsed()) deps.expandShellDrawer(drawer);
    },

    /** The active task's editor goes narrow, kept out of sight. */
    narrowEditor() {
      const task = selectActiveTask(useProjects.getState());
      if (task) useEditors.getState().hide(task.path);
    },

    /**
     * Close `cwd`'s editor (asking about unsaved edits); if the keyboard was
     * in it, it goes on (the task's last pane, else the TUI). RAF defers past
     * React's commit, so the editor is gone before focus is placed. A shown
     * editor goes narrow first and closes once it has eased (`pendingClose`).
     */
    closeEditor(cwd: string) {
      void mayCloseEditor(cwd).then((ok) => {
        if (!ok) return;
        const editors = useEditors.getState();
        const shown =
          editors.byCwd[cwd]?.hidden === false &&
          selectActiveTask(useProjects.getState())?.path === cwd &&
          inspector?.isCollapsed() === false;
        if (shown) {
          pendingClose = cwd;
          editors.hide(cwd);
        } else editors.close(cwd);
        requestAnimationFrame(deps.healFocus);
      });
    },

    /** Whether the active task's editor shows: narrow or collapsed, the
     *  sidebar keeps it out of sight, and Escape doesn't close what can't be
     *  seen. */
    editorShown: () => get().expanded && inspector?.isCollapsed() === false,

    /** The shell's group reports a completed change of its layout. */
    shellLayoutChanged(layout: ShellLayout, meta: { requestedLayout?: ShellLayout }) {
      const changed = leftWidth.report({
        set: Object.keys(layout).join(),
        asked: (meta.requestedLayout ?? layout).sidebar ?? 0,
        shown: layout.sidebar ?? 0,
        inspectorShown: layout.changes ?? 0,
        dashAsked: dashAsks,
        collapsed: sidebarPanel.current?.isCollapsed() ?? true,
      });
      if (changed) saveSidebarWidth(leftKeptPct());
      if (layout.changes === undefined) return;
      fitter.inspectorLaidOut({
        asked: (meta.requestedLayout ?? layout).changes ?? 0,
        shown: layout.changes,
        dashAsked: dashAsks,
        collapsed: inspector?.isCollapsed() ?? true,
        expanded: get().expanded,
      });
    },

    // The panels' own collapse and expand (a click, a drag, `collapse()`).
    sidebarCollapsed() {
      fitter.collapsed('left');
      useSettings.getState().setSidebarCollapsed(true);
      clearAnimating('sidebarAnimating', motion.easeNow());
    },
    sidebarExpanded({ mount }: PanelReport) {
      if (!mount) fitter.leftOpened();
      useSettings.getState().setSidebarCollapsed(false);
      clearAnimating('sidebarAnimating', motion.easeNow());
    },
    inspectorCollapsed() {
      fitter.collapsed('inspector');
      expandedAtCollapse = get().expanded;
      useSettings.getState().setTaskSidebarCollapsed(true);
      clearAnimating('taskSidebarAnimating', motion.easeNow());
    },
    /** The panel comes back at the width it collapsed from, unless it went
     *  narrow or expanded meanwhile, or the layout was saved expanded (Dash
     *  quit with the editor shown). A mount's report is how the panel landed
     *  (a plan's width, or the width's to give back), not a show: it came
     *  from no collapse, and the person opened nothing. One a fit gave
     *  back is at the share the fit chose, whatever that is. */
    inspectorExpanded({ mount }: PanelReport) {
      const byFit = fitter.inspectorOpened();
      if (!mount) fitter.release('inspector');
      useSettings.getState().setTaskSidebarCollapsed(false);
      clearAnimating('taskSidebarAnimating', motion.easeNow());
      const panel = inspector;
      if (!panel || byFit) return;
      const { expanded } = get();
      const width = widthOnShow({
        expandedAtCollapse: mount ? expanded : expandedAtCollapse,
        expanded,
        restored: panel.getSize().asPercentage,
        widths: loadInspectorWidths(),
        narrowMax: INSPECTOR_NARROW_MAX_PCT,
      });
      if (width === null) return;
      // A microtask later: the library calls this from its ResizeObserver, and
      // holds the reports of what is asked there back until that ends, by when
      // the ask is no longer told as Dash's.
      queueMicrotask(() => {
        if (inspector === panel) resizeInspector({ pct: width, expanded });
      });
    },
  };

  const refs = {
    /** The shell's group: a ref callback, as a launch gives the app sidebar
     *  its kept width (a microtask later: `inspectorPanel` says why) and fits
     *  once it is there (what an earlier run's narrow window took comes back). */
    shellGroup(handle: GroupImperativeHandle | null) {
      shellGroup.current = handle && dashGroup(handle);
      if (!handle) return;
      queueMicrotask(() => keepLeftAcrossSet(null));
      fitter.schedule();
    },
    sidebarPanel,
    shellDrawerPanel,
    sidebarBody,
    inspectorBody,
    /**
     * The task sidebar's handle: a ref callback. Unmounted, any plan on it
     * stops. A change of `expanded` that came before the panel mounted is
     * planned once it has, before the paint: a microtask later, as the
     * library hands the ref a stub (no size, never collapsed) whose methods
     * go live in a later layout effect of the same commit. The left sidebar
     * is put back as it was in a microtask queued before that one, on every
     * call (with no note of its rail too: the set comes with a width of its
     * own): the library lays the new set out in the same commit, and the plan
     * reads the left's width.
     */
    inspectorPanel(handle: PanelImperativeHandle | null) {
      const mounted = handle && dashPanel(handle);
      inspector = mounted;
      const leftCollapsed = leftCollapsedBeforeSet;
      leftCollapsedBeforeSet = null;
      queueMicrotask(() => keepLeftAcrossSet(leftCollapsed));
      // A taken task sidebar that mounts open is the fit's to give back.
      if (handle) fitter.schedule();
      if (!handle) {
        cancelExpandPlan();
        cancelExpandPlan = () => false;
        motion.stop();
        releaseLandedList();
        return;
      }
      if (!planOnMount) return;
      planOnMount = false;
      queueMicrotask(() => {
        if (inspector === mounted) planExpanded(get().expanded, 'mount');
      });
    },
  };

  /** The task sidebar shows its rail: once it has closed and until it opens
   *  (`AppShell`'s `taskRailed`). */
  const inspectorRailed = () => useSettings.getState().taskSidebarCollapsed && !get().motion;

  /** The active task, its file `dashctl show`n and still to come on screen
   *  (its nonce), and whether the task sidebar shows its editor expanded
   *  (out of its rail). */
  const selectShowing = () => {
    const task = selectActiveTask(useProjects.getState());
    return {
      taskId: task?.id ?? null,
      cwd: task?.path ?? null,
      pending: task ? pendingShow(task.id) : null,
      onScreen: get().expanded && !inspectorRailed(),
    };
  };

  /**
   * The active task's sidebar puts a shown file on screen: out of its rail if
   * collapsed, the editor expanded, then the list column folds beside it
   * (`putShownOnScreen`), which waits for both: the list panel mounts with the
   * split, and a collapsed sidebar hides it. A microtask later, past the store
   * update (not its render: the list panel lines itself up with the fold as it
   * mounts, `treePanel`).
   */
  const showingChanged = () =>
    queueMicrotask(() => {
      const { taskId, cwd, pending, onScreen } = selectShowing();
      if (taskId === null || cwd === null || pending === null) return;
      if (onScreen) {
        putShownOnScreen(taskId, pending);
        return;
      }
      if (inspectorRailed()) actions.showInspectorNarrow({ terminal: false });
      // An agent's show is an editor open, so it keeps the planned motion even
      // right after a switch landed narrow.
      useEditors.getState().open({ cwd, filePath: '' });
    });

  /** Watches the active task's editor: `expanded` and its planned motion;
   *  and a shown file coming on screen. */
  const module = (next: LayoutDeps): StoreModule => ({
    name: 'layout',
    after: ['projects', 'editor'],
    init({ add }) {
      deps = next;
      leftWidth = createLeftWidth(loadSidebarWidth());
      add(
        onSelect(anyOf(useProjects, useEditors), selectShown, shownChanged, {
          equals: shallowEqual,
        }),
      );
      // `AppShell` mounts the task sidebar on exactly this condition (`shown`).
      // Flipped back before React rendered the first flip, the set doesn't
      // change: a note kept would be applied, stale, at a later one. A flip
      // with the same selection is its task's list arriving. At launch, the
      // case this is for, the shell renders before main hands over the tasks
      // of the task it restores: the library's layout for the set is the
      // person's own, and the one shown till then was none of theirs. (A task
      // selected before its project's list loads lands the same way, and its
      // set keeps the library's layout too.)
      add(
        onSelect(
          useProjects,
          (s) => ({ shown: selectActiveTask(s) !== null, taskId: s.activeTaskId }),
          (next, prev) => {
            if (next.shown === prev?.shown || next.taskId === prev?.taskId) return;
            leftCollapsedBeforeSet =
              leftCollapsedBeforeSet === null
                ? (sidebarPanel.current?.isCollapsed() ?? null)
                : null;
          },
          { equals: shallowEqual },
        ),
      );
      add(
        onSelect(
          anyOf(useProjects, useEditorTabs, useSettings, useLayout),
          selectShowing,
          showingChanged,
          { equals: shallowEqual, immediate: true },
        ),
      );
      set({ expanded: selectExpanded(useProjects.getState(), useEditors.getState()) });
      add(fitter.start());
      // The wait can end without the task (deleted): no task sidebar mounts to
      // ask for the fit that settles what was given back for now.
      add(onSelect(useProjects, awaitsTask, (awaits) => !awaits && fitter.schedule()));
      add(() => {
        cancelExpandPlan();
        motion.stop();
        for (const cancel of pendingClears) cancel();
        pendingClears.clear();
        deps = NO_DEPS;
      });
    },
  });

  return { useLayout, actions, refs, module };
}

export type Layout = ReturnType<typeof createLayout>;
export type LayoutActions = Layout['actions'];

/** The app's layout. */
export const layout = createLayout();
export const useLayout = layout.useLayout;
export const layoutModule = layout.module;
