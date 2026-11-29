import { create } from 'zustand';
import { flushSync } from 'react-dom';
import {
  panelEaseMs,
  RAIL_PX,
  type Held,
  type PanelExtent,
  type PanelImperativeHandle,
} from '@renderer/ui';
import {
  handOffWidth,
  loadInspectorWidths,
  narrowFromList,
  planExpand,
  saveInspectorWidth,
  SIDEBAR_GUTTER_PX,
  type SidebarMotion,
  viewRowMinPx,
  widthOnExpandedToggle,
  widthOnShow,
} from '@renderer/features/inspector';
import { leftSidebarMinPx, LEFT_SIDEBAR_MIN_PX } from '@renderer/features/sidebar';
import {
  mayCloseEditor,
  pendingShow,
  putShownOnScreen,
  useEditors,
  useEditorTabs,
} from '@renderer/features/editor';
import { anyOf, onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { whenFramesSettle } from '@renderer/lib';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { createPlannedMotion, type MotionPlan, type MotionState } from './plannedMotion';

/*
 * The shell's layout: its three panels (the app sidebar, the centre, the task
 * sidebar) and the task sidebar's terminal drawer, their least widths, and
 * the planned motion every move of theirs takes. The panels' imperative
 * handles live here, so what moves them (a key binding, a click, the active
 * task's editor expanding) is an action anyone can call, not a callback a
 * view registers. The state is a zustand store; the actions sit beside it
 * (zustand's "no store actions" practice), as they hold the handles.
 *
 * The task sidebar is collapsed (its rail), narrow (one column) or expanded
 * (the editor beside the list): collapsing is the panel's own; narrow ⇄
 * expanded follows the active task's editor (shown or hidden), which
 * `layoutModule` watches.
 */

/** Chrome around the pinned TUI canvas (panel padding + drawer gutter) added
 *  to the measured canvas px so the panel hugs it without clipping. */
const TUI_PANEL_CHROME_PX = 52;
/** Trim the hugged panel width — the canvas has built-in right whitespace, so
 *  the panel can sit narrower than the full canvas without clipping content. */
const TUI_PANEL_WIDTH_SCALE = 0.85;
/** Bounds for the hugged right-panel width (%): the panel's min, and the
 *  widest a narrow sidebar opens at. */
export const TUI_PANEL_MIN_PCT = 14;
export const TUI_PANEL_MAX_PCT = 40;
/** The task sidebar's widest (expanded): wide enough that the centre can go
 *  down to its own floor, MAIN_MIN_PX, beside a review. */
export const INSPECTOR_MAX_PCT = 85;
/** The centre (the agent's terminal) at its narrowest, in px: its header's
 *  name, branch and actions still fit, and the TUI reflows to it. */
export const MAIN_MIN_PX = 280;
/** The shell's two resize handles and rounding, in px: what an expanding
 *  task sidebar leaves beside the centre's MAIN_MIN_PX. */
const SHELL_SLACK_PX = 8;
/** The split's list column at its widest share (%), as `RightInspector`
 *  bounds it in normal mode (review mode's 60 is looser). */
const LIST_MAX_PCT = 50;
/** How long expanding waits for an editor opening for the first time to
 *  mount before it eases anyway (it then fades in when it arrives). */
const EDITOR_MOUNT_WAIT_MS = 300;
/** The most a show opening the terminal waits for its held layout to lay
 *  out before it opens the drawer. */
const SHOW_LAYOUT_WAIT_MS = 250;

/** What the layout needs from the browser-only parts of the app. */
export interface LayoutDeps {
  /** Hand the keyboard to the task's Claude Code TUI. */
  focusTask(taskId: string): void;
  /** Open the terminal drawer to the size it had (`expandShellDrawer`). */
  expandShellDrawer(drawer: PanelImperativeHandle): void;
}

export interface LayoutState {
  /** The active task's editor shows expanded beside the list. */
  expanded: boolean;
  /** The task sidebar's planned motion, if it holds its content (see
   *  `SidebarMotion`); `leftHold`: the left sidebar's, while it eases;
   *  `motionPhase`: where any planned motion is. */
  motion: SidebarMotion | null;
  leftHold: Held | null;
  motionPhase: SidebarMotion['phase'] | null;
  /** The panels' `animate` flags: set as a move starts, cleared once eased. */
  sidebarAnimating: boolean;
  changesAnimating: boolean;
  /** The view tabs' least widths (px), once measured. */
  sidebarTabsPx: number | undefined;
  inspectorTabsPx: number | undefined;
}

/** The app sidebar's least width: its view row's, once measured, never
 *  under its floor. Narrower, it snaps to its rail (T16). */
export const sidebarMinSize = (s: LayoutState): number =>
  s.sidebarTabsPx === undefined ? LEFT_SIDEBAR_MIN_PX : leftSidebarMinPx(s.sidebarTabsPx);

/** The task sidebar's least width: its view row's once measured (its tabs'
 *  labels in full), its floor share until then. */
export const inspectorMinSize = (s: LayoutState): number | string =>
  s.inspectorTabsPx === undefined ? `${TUI_PANEL_MIN_PCT}%` : viewRowMinPx(s.inspectorTabsPx);

/** Whether the active task's editor shows expanded. */
export function selectExpanded(
  projects: Parameters<typeof selectActiveTask>[0],
  editors: ReturnType<typeof useEditors.getState>,
): boolean {
  const task = selectActiveTask(projects);
  const editor = task ? editors.byCwd[task.path] : undefined;
  return !!editor && !editor.hidden;
}

/** A ref the panels and frames fill in (`panelRef`, `bodyRef`). */
interface Slot<T> {
  current: T | null;
}

const groupWidthOf = (el: Element | null | undefined): number | undefined =>
  el?.closest('[data-slot="resizable-panel-group"]')?.clientWidth;

const INITIAL: LayoutState = {
  expanded: false,
  motion: null,
  leftHold: null,
  motionPhase: null,
  sidebarAnimating: false,
  changesAnimating: false,
  sidebarTabsPx: undefined,
  inspectorTabsPx: undefined,
};

/** A layout: its store, its actions, the refs its panels fill in and the
 *  module that watches the editor. One per app; tests make their own. */
export function createLayout() {
  const useLayout = create<LayoutState>(() => INITIAL);
  const set = useLayout.setState;
  const get = useLayout.getState;
  let deps: LayoutDeps = { focusTask: () => {}, expandShellDrawer: () => {} };

  // The panels' handles and the frames' bodies, filled in as they mount.
  const sidebarPanel: Slot<PanelImperativeHandle> = { current: null };
  const shellDrawerPanel: Slot<PanelImperativeHandle> = { current: null };
  const sidebarBody: Slot<HTMLDivElement> = { current: null };
  const inspectorBody: Slot<HTMLDivElement> = { current: null };
  let inspector: PanelImperativeHandle | null = null;

  // While expanding collapsed the left sidebar (D259): the room it freed (%
  // of the shell), given back as the sidebar goes narrow. Null once the user
  // toggles the left sidebar themselves.
  let leftFreedByExpand: number | null = null;
  // Whether the width the task sidebar comes back at is the expanded one
  // (set however it collapsed).
  let expandedAtCollapse = false;
  // The width before a side-car TUI sized the panel to hug it.
  let sizeBeforeTui: number | null = null;
  // The width (%) the panel had when the user last hid it: showing goes back
  // to it (the library's own is out of reach, and the motion holds the
  // content at it before the panel opens).
  let shownPct: number | null = null;
  // The editor closing (`closeEditor`) closes once it has gone narrow.
  let pendingClose: string | null = null;
  let editorIsMounted = false;
  let onEditorMounted: (() => void) | null = null;
  // A change of `expanded` that came before the task sidebar's panel
  // mounted (a task selected from the project page): planned once it has.
  let planOnMount = false;
  let cancelExpandPlan = () => {};

  // The left sidebar's extent: the motion reads its panel's end layout in px
  // from the shell's width (the panel's own px is mid-transition).
  const measureLeft = (): PanelExtent | null => {
    const panel = sidebarPanel.current;
    const groupPx = groupWidthOf(sidebarBody.current);
    if (!panel || !groupPx) return null;
    return {
      px: (panel.getSize().asPercentage / 100) * groupPx,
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
    animate: ({ changes, sidebar }) =>
      set({
        ...(changes !== undefined && { changesAnimating: changes }),
        ...(sidebar !== undefined && { sidebarAnimating: sidebar }),
      }),
  });
  const runMotion = (plan: MotionPlan) => motion.run(plan);
  const inspectorGroupPx = () => groupWidthOf(inspectorBody.current) ?? window.innerWidth;
  const focusActiveTask = () => {
    const id = useProjects.getState().activeTaskId;
    if (id) requestAnimationFrame(() => deps.focusTask(id));
  };
  const clearAnimating = (flag: 'sidebarAnimating' | 'changesAnimating', ms: number) =>
    setTimeout(() => set({ [flag]: false }), ms);

  // Hide ⇄ show is the planned motion too (D264): hiding, the content stays
  // as it is, clipped by the closing panel, until it has closed; showing, it
  // is there at the width the panel opens to before it opens. The editor,
  // expanded, keeps its width and doesn't fade.
  // Showing; `restoreLeft`: the left sidebar comes back in the same ease
  // (the rail's show, narrowing a sidebar whose expanding collapsed it);
  // `withTerminal`: the terminal drawer opens in the held layout, before the
  // ease, so the content the panel opens on is its end layout, and the active
  // terminal takes the keyboard once the motion is over.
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
        narrowMax: TUI_PANEL_MAX_PCT,
      }) ?? restored;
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
        if (restoreLeft) sidebarPanel.current?.expand();
        panel.resize(`${pct}%`);
        return Math.round((groupPx * panel.getSize().asPercentage) / 100);
      },
      // As the `focusTerminal` shortcut does, in the drawer.
      done: withTerminal
        ? () =>
            inspectorBody.current
              ?.querySelector<HTMLElement>('.terminal-drawer .xterm-helper-textarea')
              ?.focus()
        : undefined,
    });
  };

  // The editor closing (`closeEditor`) closes once it has gone narrow;
  // expanding again keeps it.
  const settleClose = () => {
    const cwd = pendingClose;
    pendingClose = null;
    if (cwd && useEditors.getState().byCwd[cwd]?.hidden) useEditors.getState().close(cwd);
  };

  // Expanding eases the task sidebar to its expanded width, going narrow back
  // to its narrow one, each remembered. One panel, resized: swapping panels
  // re-registers them, and the width jumps.
  //
  // The motion is planned so nothing arrives mid-ease (D177, D258, D259): the
  // sidebar takes its expanded layout first (split, the editor mounted but
  // clear), held at the expanded width and clipped by the panel, its list
  // exactly as wide as the narrow column was, so the list never moves and
  // only the panel's edge does. Expanding collapses the left sidebar in the
  // same ease, its room going to the editor; going narrow gives it back
  // unless the user has toggled it since. The ease (EXPAND_EASE_MS,
  // `ease-calm`, for every panel and the editor's fade) then starts, and the
  // editor fades in over it (out, going narrow). Going narrow, the split
  // holds until the ease ends, the narrow column taking the list's width. An
  // editor opening for the first time is waited for (up to
  // EDITOR_MOUNT_WAIT_MS), so Monaco's start-up lands before the ease, not
  // in it.
  //
  // Planned as the editor's state changes, before React renders it: the
  // held layout lands in the same render as the change (the editor never
  // shows for a frame before it clears), and going narrow measures the
  // split's list while it is still there.
  //
  // A task switch (`switched`) that lands narrow holds nothing: the content
  // swaps wholesale, and the list it would measure is the outgoing task's
  // (another mode's clamp, say). The panel eases straight to the narrow
  // width.
  const planExpanded = (expanded: boolean, switched = false) => {
    cancelExpandPlan();
    cancelExpandPlan = () => {};
    const panel = inspector;
    const left = sidebarPanel.current;
    // No task: its sidebar unmounts with this render; nothing to plan on it.
    if (!useProjects.getState().activeTaskId) {
      motion.stop();
      return;
    }
    if (!panel || !left) return;
    const collapsed = panel.isCollapsed();
    const groupPx = inspectorGroupPx();
    const widths = loadInspectorWidths();
    // Expanding collapses the left sidebar; going narrow restores it if
    // expanding did.
    const collapseLeft = expanded && !left.isCollapsed();
    const restoreLeft = !expanded && leftFreedByExpand !== null && left.isCollapsed();
    const freedPct = collapseLeft ? left.getSize().asPercentage - (RAIL_PX / groupPx) * 100 : 0;
    if (!collapsed) {
      // The expanded width is kept without the room the left sidebar lent it.
      saveInspectorWidth(
        expanded ? 'narrow' : 'expanded',
        panel.getSize().asPercentage - (restoreLeft ? (leftFreedByExpand ?? 0) : 0),
      );
    }
    if (!expanded) leftFreedByExpand = null;
    let width = widthOnExpandedToggle({ expanded, collapsed, widths });
    let listPct: number | undefined;
    if (width !== null && expanded) {
      // The narrow column's width, which the split's list keeps.
      const listPx = collapsed ? (widths.narrow / 100) * groupPx : panel.getSize().inPixels;
      const leftAfterPx = collapseLeft ? RAIL_PX : left.getSize().inPixels;
      const plan = planExpand({
        groupPx,
        listPx,
        expandedPct: widths.expanded,
        freedPx: (freedPct / 100) * groupPx,
        maxPx: Math.min(
          (INSPECTOR_MAX_PCT / 100) * groupPx,
          groupPx - leftAfterPx - MAIN_MIN_PX - SHELL_SLACK_PX,
        ),
        listMaxPct: LIST_MAX_PCT,
      });
      width = plan.panelPct;
      listPct = plan.listPct;
    } else if (width !== null && !switched) {
      // The list panel, which the narrow column keeps.
      const list = inspectorBody.current?.querySelector('[data-panel][id="list"]');
      const listPx = list?.getBoundingClientRect().width;
      if (listPx) {
        width = narrowFromList({ groupPx, listPx, min: TUI_PANEL_MIN_PCT, max: TUI_PANEL_MAX_PCT });
        // The split holds till the ease ends, its list where it was.
        listPct = (listPx / (panel.getSize().inPixels - SIDEBAR_GUTTER_PX)) * 100;
      }
    }
    if (expanded) pendingClose = null;
    if (width === null) {
      motion.stop();
      settleClose();
      // Narrow behind a collapsed task sidebar: the left sidebar comes back
      // on its own, through the planned motion so its content fades in at
      // its width (`leftHold`).
      if (restoreLeft) runMotion({ movesLeft: true, move: () => left.expand() });
      return;
    }
    const targetWidth = width;
    if (switched && !expanded) {
      cancelExpandPlan = runMotion({
        movesLeft: restoreLeft,
        move: () => {
          if (inspector !== panel) return;
          panel.resize(`${targetWidth}%`);
          if (restoreLeft) left.expand();
        },
        done: settleClose,
      });
      return;
    }
    // The expanded width: where expanding goes, where narrowing comes from.
    const heldPx = Math.round(Math.max(panel.getSize().inPixels, (groupPx * targetWidth) / 100));
    cancelExpandPlan = runMotion({
      hold: { width: heldPx, to: expanded ? 'expanded' : 'narrow', listPct },
      // An editor opening for the first time is waited for, so Monaco's
      // start-up lands before the ease, not in it.
      ready:
        expanded && !editorIsMounted
          ? (go) => {
              const timer = setTimeout(() => onEditorMounted?.(), EDITOR_MOUNT_WAIT_MS);
              onEditorMounted = () => {
                onEditorMounted = null;
                clearTimeout(timer);
                go();
              };
              return () => {
                onEditorMounted = null;
                clearTimeout(timer);
              };
            }
          : undefined,
      movesLeft: collapseLeft || restoreLeft,
      // Room is freed before it is taken, so the centre's minimum never
      // clamps a panel mid-plan. A panel unmounted meanwhile is left be.
      move: () => {
        if (inspector !== panel) return;
        if (collapseLeft) {
          left.collapse();
          leftFreedByExpand = freedPct;
        }
        panel.resize(`${targetWidth}%`);
        if (restoreLeft) left.expand();
      },
      done: settleClose,
    });
  };

  /** The active task and whether its editor shows expanded. */
  const selectShown = () => ({
    expanded: selectExpanded(useProjects.getState(), useEditors.getState()),
    taskId: useProjects.getState().activeTaskId,
  });

  /** A new `expanded`, as the active task or its editor changes. */
  const shownChanged = (
    next: ReturnType<typeof selectShown>,
    prev: ReturnType<typeof selectShown> | undefined,
  ) => {
    if (next.expanded === prev?.expanded) return;
    const { expanded, taskId } = next;
    set({ expanded });
    // No task sidebar yet: one mounts with this render if a task is active,
    // and plans then (`inspectorPanel`).
    planOnMount = !inspector && !!taskId;
    planExpanded(expanded, !!prev?.taskId && !!taskId && prev.taskId !== taskId);
  };

  const actions = {
    /** Each view row's least width (px) as its tabs measure it. */
    setSidebarTabsPx: (px: number) => set({ sidebarTabsPx: px }),
    setInspectorTabsPx: (px: number) => set({ inspectorTabsPx: px }),

    /**
     * ⌘B and the left sidebar's own toggle. They take the planned motion too
     * (D266): the task sidebar's content isn't held (it keeps its width, or
     * reflows as it takes or gives the room); the left sidebar's content
     * follows the motion's rail rule (`sidebarRail`), held at its width and
     * faded (`leftHold`). With the task sidebar expanded, the room the left
     * sidebar frees goes to the task sidebar and the room it takes comes back
     * from it: the centre keeps its width. Otherwise the centre gives and
     * takes, as the library does.
     */
    toggleSidebar() {
      if (!sidebarPanel.current) return;
      // The user's call now: going narrow leaves the left sidebar as it is.
      leftFreedByExpand = null;
      runMotion({
        movesLeft: true,
        move: () => {
          const panel = sidebarPanel.current;
          if (!panel) return;
          const handOff = get().expanded && !!inspector && !inspector.isCollapsed();
          const leftBefore = panel.getSize().asPercentage;
          const inspectorBefore = inspector?.getSize().asPercentage ?? 0;
          if (panel.isCollapsed()) panel.expand();
          else panel.collapse();
          if (!handOff || !inspector) return;
          inspector.resize(
            `${handOffWidth({
              inspector: inspectorBefore,
              leftBefore,
              leftAfter: panel.getSize().asPercentage,
              min: TUI_PANEL_MIN_PCT,
              max: INSPECTOR_MAX_PCT,
            })}%`,
          );
        },
      });
    },

    /**
     * ⌘⌥B and the Hide/Show control. Collapsing (to its rail) hides the task
     * sidebar without closing the editor: it stays mounted out of sight
     * (tabs, panes, unsaved edits) and showing brings it back at the width
     * it left. Collapsing takes the keyboard from it back to the task's
     * Claude Code TUI.
     */
    toggleInspector() {
      const panel = inspector;
      if (!panel) return;
      if (panel.isCollapsed()) {
        showInspector(false);
        return;
      }
      shownPct = panel.getSize().asPercentage;
      // The TUI's hugging width isn't a width the user chose.
      if (sizeBeforeTui === null) {
        saveInspectorWidth(get().expanded ? 'expanded' : 'narrow', panel.getSize().asPercentage);
      }
      const hadFocus = inspectorBody.current?.contains(document.activeElement) ?? false;
      runMotion({
        hold: { width: Math.round(panel.getSize().inPixels), to: 'hidden' },
        move: () => void (inspector === panel && panel.collapse()),
      });
      if (hadFocus) focusActiveTask();
    },

    /**
     * The rail's clicks show the sidebar narrow; `terminal`: its drawer
     * opened, the active terminal focused once the show is over. Hidden
     * expanded, it goes narrow behind the rail first (committed at once, so
     * the show plans from the narrow width and layout), then shows; the left
     * sidebar, if expanding collapsed it, comes back in the show's ease, not
     * on its own.
     */
    showInspectorNarrow({ terminal }: { terminal: boolean }) {
      if (!inspector?.isCollapsed()) return;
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

    /** Open or close the task's terminal drawer; reads the panel, not the
     *  setting, so it can't go stale. */
    toggleShellDrawer() {
      const panel = shellDrawerPanel.current;
      if (!panel) return;
      useUi.getState().setShellDrawerAnimating(true);
      if (panel.isCollapsed()) panel.expand();
      else panel.collapse();
    },

    /** The active task's editor goes narrow, kept out of sight. */
    narrowEditor() {
      const task = selectActiveTask(useProjects.getState());
      if (task) useEditors.getState().hide(task.path);
    },

    /**
     * Close `cwd`'s editor (asking about unsaved edits) and hand the keyboard
     * back to the task's Claude Code TUI. RAF defers past React's commit so
     * the editor is gone before xterm grabs focus. An editor shown in its
     * task's sidebar goes narrow first, through the planned motion (D264),
     * and closes once it has eased (`pendingClose`, settled by the plan), so
     * the panel's edge eases rather than the split dropping at once.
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
        focusActiveTask();
      });
    },

    /** Whether the active task's editor shows: narrow or collapsed, the
     *  sidebar keeps it out of sight, and Escape doesn't close what can't be
     *  seen. */
    editorShown: () => get().expanded && inspector?.isCollapsed() === false,

    /**
     * While a side-car TUI is the active drawer tab, smoothly size the right
     * panel (the drawer lives inside it) to hug the TUI's pinned canvas —
     * clack can't reflow, so the panel fits the canvas, not the reverse.
     * Restore the user's width when the TUI finishes / closes / is
     * cancelled. The drawer stays mounted while the sidebar is collapsed:
     * that never expands it.
     */
    tuiPanelActive(active: boolean, canvasPx?: number) {
      const panel = inspector;
      if (!panel) return;
      if (active) {
        // canvasPx may arrive 0/undefined on the first frame; ignore until a
        // real measurement lands so we don't snap to a bogus width.
        if (!canvasPx || sizeBeforeTui !== null) return;
        if (panel.isCollapsed()) return;
        const targetPct = Math.max(
          TUI_PANEL_MIN_PCT,
          Math.min(
            TUI_PANEL_MAX_PCT,
            (((canvasPx + TUI_PANEL_CHROME_PX) * TUI_PANEL_WIDTH_SCALE) / window.innerWidth) * 100,
          ),
        );
        sizeBeforeTui = panel.getSize().asPercentage;
        set({ changesAnimating: true });
        panel.resize(`${targetPct}%`);
        clearAnimating('changesAnimating', panelEaseMs());
      } else {
        const prev = sizeBeforeTui;
        sizeBeforeTui = null;
        if (prev === null || panel.isCollapsed()) return;
        set({ changesAnimating: true });
        panel.resize(`${prev}%`);
        clearAnimating('changesAnimating', panelEaseMs());
      }
    },

    /** The task sidebar's editor mounted (its lazy chunk loaded) or not. */
    editorMounted(mounted: boolean) {
      editorIsMounted = mounted;
      if (mounted) onEditorMounted?.();
    },

    // The panels' own collapse and expand (a click, a drag, `collapse()`).
    sidebarCollapsed() {
      useSettings.getState().setSidebarCollapsed(true);
      clearAnimating('sidebarAnimating', motion.easeNow());
    },
    sidebarExpanded() {
      useSettings.getState().setSidebarCollapsed(false);
      clearAnimating('sidebarAnimating', motion.easeNow());
    },
    inspectorCollapsed() {
      expandedAtCollapse = get().expanded;
      useSettings.getState().setChangesPanelCollapsed(true);
      clearAnimating('changesAnimating', motion.easeNow());
    },
    /** The panel comes back at the width it collapsed from, unless it went
     *  narrow or expanded meanwhile, or the layout was saved expanded (Dash
     *  quit with the editor shown). Dragged out of its rail, it keeps the
     *  width the drag left it. */
    inspectorExpanded({ dragged }: { dragged: boolean }) {
      useSettings.getState().setChangesPanelCollapsed(false);
      clearAnimating('changesAnimating', motion.easeNow());
      const panel = inspector;
      if (!panel || dragged) return;
      const width = widthOnShow({
        expandedAtCollapse,
        expanded: get().expanded,
        restored: panel.getSize().asPercentage,
        widths: loadInspectorWidths(),
        narrowMax: TUI_PANEL_MAX_PCT,
      });
      if (width !== null) panel.resize(`${width}%`);
    },
  };

  const refs = {
    sidebarPanel,
    shellDrawerPanel,
    sidebarBody,
    inspectorBody,
    /**
     * The task sidebar's handle: a ref callback. Unmounted, any plan on it
     * stops. A change of `expanded` that came before the panel mounted is
     * planned once it has, before the paint: a microtask later, as the
     * library hands the ref a stub (no size, never collapsed) whose methods
     * go live in a later layout effect of the same commit.
     */
    inspectorPanel(handle: PanelImperativeHandle | null) {
      inspector = handle;
      if (!handle) {
        cancelExpandPlan();
        cancelExpandPlan = () => {};
        motion.stop();
        return;
      }
      if (!planOnMount) return;
      planOnMount = false;
      queueMicrotask(() => {
        if (inspector === handle) planExpanded(get().expanded);
      });
    },
  };

  /** The task sidebar shows its rail: once it has closed and until it opens
   *  (`AppShell`'s `taskRailed`). */
  const inspectorRailed = () => useSettings.getState().changesPanelCollapsed && !get().motion;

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
   * The active task's sidebar puts a shown file on screen: it comes out of
   * its rail if collapsed (narrow first, as the rail's click shows it) and
   * opens the editor expanded (the left sidebar folds to its rail, D259);
   * once the editor shows expanded, the list column folds beside it
   * (`putShownOnScreen`). Folding waits for both: the list panel it folds
   * mounts with the split, and a collapsed sidebar hides it, so the file
   * would never come on screen. A microtask later, past the store update
   * that brought it (not past its render: React may commit the split after
   * the list's fold is set, and the list panel lines itself up with the fold
   * as it mounts, `treePanel`), as the show runs a planned motion.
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
      useEditors.getState().open({ cwd, filePath: '' });
    });

  /** Watches the active task's editor: `expanded` and its planned motion;
   *  and a shown file coming on screen. */
  const module = (next: LayoutDeps): StoreModule => ({
    name: 'layout',
    after: ['projects', 'editor'],
    init({ add }) {
      deps = next;
      add(
        onSelect(anyOf(useProjects, useEditors), selectShown, shownChanged, {
          equals: shallowEqual,
        }),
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
      add(() => {
        cancelExpandPlan();
        motion.stop();
        deps = { focusTask: () => {}, expandShellDrawer: () => {} };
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
