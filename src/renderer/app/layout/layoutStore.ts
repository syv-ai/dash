import { flushSync } from 'react-dom';
import { create } from 'zustand';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import { heldAcrossRail, type Held } from '@renderer/lib';
import {
  listLeastPx,
  setShellDrawerAnimating,
  SIDEBAR_GUTTER_PX,
  type SidebarMotion,
} from '@renderer/features/inspector';
import { LEFT_SIDEBAR_MIN_PX, leftSidebarMinPx } from '@renderer/features/sidebar';
import {
  EDITOR_DEFAULT_COLUMNS,
  mayCloseEditor,
  pendingShow,
  putShownOnScreen,
  useEditors,
  useEditorTabs,
  useListFold,
} from '@renderer/features/editor';
import { anyOf, onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { modeOf, useReviewModes } from '@renderer/features/review';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { createPlannedMotion, type MotionPlan } from './plannedMotion';
import {
  dragged,
  expanded,
  inspectorToggled,
  leastPx,
  leftToggled,
  mostPx,
  narrowed,
  reset,
  type ShellSide,
  type ShellState,
  shownListPct,
  shownNarrow,
  type ShownShell,
  shownShell,
  situated,
  switched,
} from './shellModel';
import { type KeptShell, loadShell, saveShell } from './shellStorage';

/*
 * The shell's layout: its three columns (the app sidebar, the centre, the task
 * sidebar) and the task sidebar's terminal drawer. The widths are the model's
 * (`shellModel`): an act takes its next state at once, and what shows follows
 * from that, at once or through the planned motion. So what moves them (a key
 * binding, a click, the active task's editor expanding) is an action anyone
 * can call, not a callback a view registers. The zustand store holds only what
 * views show; the actions sit beside it (zustand's "no store actions"
 * practice), as they hold the state. Narrow ⇄ expanded follows the active
 * task's editor, which `layoutModule` watches.
 */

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

/** How far a sidebar's handle takes it, px: its least open, and its most. */
interface Reach {
  least: number;
  most: number;
}

export interface LayoutState {
  expanded: boolean;
  /** The columns' widths on screen; while a planned motion holds, those it
   *  leaves. Whether a sidebar shows its rail is read here, never from the
   *  settings, which hold what the person asked for. */
  shown: ShownShell;
  reach: Record<ShellSide, Reach>;
  /** The task sidebar's planned motion, if it holds its content (see
   *  `SidebarMotion`); `leftHold`: the left sidebar's, while it eases;
   *  `motionPhase`: where any planned motion is. */
  motion: SidebarMotion | null;
  leftHold: Held | null;
  motionPhase: SidebarMotion['phase'] | null;
  /** The list column's share of the split (%) an expanded landing planned,
   *  as wide as the narrow column was: a landing has no motion to carry it
   *  (`SidebarMotion.listPct`). One-shot, as a motion's is: null once the
   *  column has taken it or the person set another, the next plan runs, or
   *  the task sidebar goes. */
  landedListPct: number | null;
}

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

/** The shell until `init` reads the window and what is stored. */
const INITIAL: ShellState = {
  asked: {
    leftOpen: true,
    leftPct: null,
    inspectorOpen: true,
    narrowPct: null,
    expandedPct: null,
  },
  groupPx: 0,
  leftMinPx: LEFT_SIDEBAR_MIN_PX,
  inspectorMinPx: null,
  editorPx: 0,
  task: false,
  expanded: false,
  editorHasRoom: false,
};

const reachOf = (s: ShellState, side: ShellSide): Reach => ({
  least: leastPx(s, side),
  most: mostPx(s, side),
});

/** A layout: its store, its actions, the refs its panels fill in and the
 *  module that watches the editor. One per app; tests make their own. */
export function createLayout() {
  let shell = INITIAL;
  /** The shell as the views show it, but for a held motion's. */
  const view = () => ({
    expanded: shell.expanded,
    shown: shownShell(shell),
    reach: { left: reachOf(shell, 'left'), inspector: reachOf(shell, 'inspector') },
  });
  const useLayout = create<LayoutState>(() => ({
    ...view(),
    motion: null,
    leftHold: null,
    motionPhase: null,
    landedListPct: null,
  }));
  const set = useLayout.setState;
  const get = useLayout.getState;
  let deps: LayoutDeps = NO_DEPS;

  const shellDrawerPanel: Slot<PanelImperativeHandle> = { current: null };
  const inspectorBody: Slot<HTMLDivElement> = { current: null };

  // `closeEditor`'s editor, closed once it has gone narrow.
  let pendingClose: string | null = null;
  // The list column's share of the shell (%) as the person last dragged it in
  // this split: what going narrow keeps. Null till they do.
  let draggedListPct: number | null = null;
  // A sidebar's handle held: the shell as it was grabbed, and as the drag last
  // left it.
  let drag: { from: ShellState; last: ShellState } | null = null;
  let saved: KeptShell = INITIAL;
  /** The task sidebar's view tabs at their least, px; null: not measured yet. */
  let inspectorTabsPx: number | null = null;

  // The running motion: the widths it leaves, and what the task sidebar's
  // content holds through it, if it does.
  let leaving = get().shown;
  let hold: Pick<SidebarMotion, 'to' | 'listPct'> | null = null;
  // The app sidebar is on its way back from a loan, by the editor going narrow
  // and not by an act on the sidebar itself.
  let leftReturning = false;

  /** Put the shell on screen, as the motion's `phase` has it. */
  const show = (phase = get().motionPhase) => {
    const now = view();
    // As wide as the wider end, so the content never re-lays out on the way.
    const width = Math.round(Math.max(leaving.inspector ?? 0, now.shown.inspector ?? 0));
    set({
      ...now,
      ...(phase === 'held' && { shown: leaving }),
      motionPhase: phase,
      motion: phase && hold ? { ...hold, phase, width } : null,
      leftHold:
        (phase === 'easing' &&
          heldAcrossRail(
            { px: leaving.left, collapsed: leaving.leftRailed },
            { px: now.shown.left, collapsed: now.shown.leftRailed },
          )) ||
        null,
    });
  };
  const motion = createPlannedMotion((phase) => {
    if (!phase) {
      hold = null;
      leftReturning = false;
    }
    show(phase);
  });

  const keep = () => {
    saveShell(shell, saved);
    saved = shell;
  };
  /** The person's act, on screen at once. */
  const act = (next: ShellState) => {
    shell = next;
    keep();
    show();
  };
  /** The person's act, eased; `holds`: how the task sidebar's content goes. */
  const ease = (next: ShellState, holds: typeof hold, plan: MotionPlan = {}) => {
    const { shown, motionPhase } = get();
    shell = next;
    keep();
    if (shallowEqual(shown, shownShell(next))) {
      // Already there: a motion taken back before it moved, a window with no
      // room for what was asked.
      if (motionPhase === 'held') motion.finish();
      else show();
      set({ landedListPct: holds?.listPct ?? null });
      plan.done?.();
      return;
    }
    leaving = shown;
    hold = holds;
    motion.run(plan);
  };

  /** The window's or a view row's change, which no motion waits for. */
  const situate = (next: Parameters<typeof situated>[1]) => {
    shell = situated(shell, next);
    show();
  };

  const reviewing = () => {
    const { activeTaskId } = useProjects.getState();
    return activeTaskId !== null && !!modeOf(activeTaskId);
  };
  const situateInspector = () => {
    if (inspectorTabsPx !== null)
      situate({ inspectorMinPx: listLeastPx(inspectorTabsPx, reviewing()) });
  };

  const inspectorRailed = () => shownShell(shell).inspectorRailed;
  const inspectorOpen = () => shell.task && !inspectorRailed();
  /** The list column rests on its rail beside the open editor. */
  const listFolded = () => shell.expanded && inspectorOpen() && useListFold.getState().listFolded;

  // A `pendingClose` editor shown again (expanded) stays open.
  const settleClose = () => {
    const cwd = pendingClose;
    pendingClose = null;
    if (cwd && useEditors.getState().byCwd[cwd]?.hidden) useEditors.getState().close(cwd);
  };

  // By the setting too: just out from behind the rail it mounted on, the
  // library has not laid the drawer out yet, and calls every panel open.
  const openDrawer = () => {
    const drawer = shellDrawerPanel.current;
    if (!drawer) return;
    const shut = drawer.isCollapsed() || useSettings.getState().shellDrawerCollapsed;
    if (shut) deps.expandShellDrawer(drawer);
  };

  // Hide ⇄ show is the planned motion too: hiding, the content stays,
  // clipped by its closing column, until it has closed; showing, it is there
  // at the width the column opens to before it opens. `withTerminal`: the
  // drawer opens with the act, before the ease and whatever becomes of it, and
  // its terminal takes the keyboard after.
  const showInspector = (next: ShellState, withTerminal = false) => {
    if (shownShell(next).inspectorRailed) {
      act(next);
      return;
    }
    if (!withTerminal) {
      ease(next, { to: 'shown' });
      return;
    }
    const taskId = useProjects.getState().activeTaskId;
    // A hide still held: the drawer is on screen, and the show over at once.
    const onScreen = !get().shown.inspectorRailed;
    if (onScreen) openDrawer();
    // Rendered here, not after: behind the rail the drawer's group has no
    // height to open in, and the held layout gives it one.
    flushSync(() =>
      ease(
        next,
        { to: 'shown' },
        {
          // A switch or a hide ends the show too: the terminal is then another
          // task's, or on its way out.
          done: () => {
            if (!taskId || useProjects.getState().activeTaskId !== taskId || !inspectorOpen())
              return;
            if (shellDrawerPanel.current?.isCollapsed() === false) deps.focusDrawer(taskId);
          },
        },
      ),
    );
    if (!onScreen) openDrawer();
  };

  // Planned so nothing arrives mid-ease: the sidebar takes its expanded layout
  // first (the editor mounted but clear), held at the expanded width and
  // clipped by its column, its list as wide as the narrow column was, so only
  // the column's edge moves. Going narrow, the split holds until the ease ends.
  //
  // Planned before React renders the change: the held layout lands in the same
  // render, so the editor never shows for a frame before it clears.
  const expand = () => {
    const next = expanded(shell);
    leftReturning = false;
    ease(
      next,
      { to: 'expanded', listPct: shownListPct(next) },
      {
        // An editor opening for the first time is waited for (its chunk), so
        // Monaco's start-up lands before the ease, not in it.
        ready: (go) => {
          let off = false;
          // A chunk that fails to load eases anyway (its boundary says so).
          const run = () => !off && go();
          void deps.loadEditor().then(run, run);
          return () => {
            off = true;
          };
        },
      },
    );
  };

  const goNarrow = (listPct: number | undefined) => {
    // The column rests on its rail beside the editor: closing the editor
    // leaves the sidebar on its rail, not opened narrow.
    const folded = listFolded();
    const next = narrowed(shell, { listFolded: folded, listPct });
    const [from, onto] = [get().shown, shownShell(next)];
    leftReturning = from.leftRailed && !onto.leftRailed;
    // From its rail there is no split to hold, and behind it nothing at all.
    const to = !from.inspectorRailed ? 'narrow' : onto.inspectorRailed ? null : 'shown';
    ease(next, to && { to }, {
      done: () => {
        // Not where a file opened again took the close back.
        if (folded && !shell.expanded) useListFold.getState().setListFolded(false);
        settleClose();
      },
    });
  };

  const selectShown = () => ({
    expanded: selectExpanded(useProjects.getState(), useEditors.getState()),
    taskId: useProjects.getState().activeTaskId,
    // `AppShell` mounts the task sidebar on this. Not the id: a launch has
    // that before the task's list, and shows the shell without it till then.
    task: selectActiveTask(useProjects.getState()) !== null,
  });

  /**
   * The active task or its editor changed. The person's own expand and
   * narrowing ease. Another task, or none, lands at once: switching is
   * frequent, and an ease per switch is a lot of movement and a relayout of
   * the terminal and editor on every frame. A motion still running ends
   * first, on the task it was for.
   */
  const shownChanged = (
    next: ReturnType<typeof selectShown>,
    prev: ReturnType<typeof selectShown> | undefined,
  ) => {
    const listPct = draggedListPct ?? undefined;
    draggedListPct = null;
    const measured = next.expanded
      ? { editorPx: deps.editorWidthPx(EDITOR_DEFAULT_COLUMNS) }
      : undefined;
    if (next.task && prev?.task && next.taskId === prev.taskId) {
      shell = { ...shell, ...measured };
      set({ landedListPct: null });
      if (next.expanded) expand();
      else goNarrow(listPct);
      return;
    }
    motion.finish();
    const folded = listFolded();
    shell = switched({ ...shell, ...measured }, next, { listFolded: folded });
    keep();
    show();
    // Its rest is the sidebar's now, and the next editor's list opens.
    if (folded && next.task && !next.expanded) useListFold.getState().setListFolded(false);
    set({ landedListPct: next.expanded && !prev?.expanded ? shownListPct(shell) : null });
  };

  const actions = {
    setSidebarTabsPx: (px: number) => situate({ leftMinPx: leftSidebarMinPx(px) }),
    setInspectorTabsPx(px: number) {
      inspectorTabsPx = px;
      situateInspector();
    },
    /** The list column took the landing's share, or the person set another
     *  (`setPct`, of the split as it is now). */
    releaseLandedList(setPct?: number) {
      const splitPx = (get().shown.inspector ?? 0) - SIDEBAR_GUTTER_PX;
      draggedListPct = setPct === undefined ? null : (setPct * splitPx) / shell.groupPx;
      if (get().landedListPct !== null) set({ landedListPct: null });
    },

    /** A sidebar's handle asks for a width, dragged or by a key. */
    resizeSidebar(side: ShellSide, px: number) {
      motion.finish();
      // Anything else that moved the shell meanwhile (a key, the window)
      // starts the drag over from there.
      if (drag?.last !== shell) drag = { from: shell, last: shell };
      shell = dragged(drag.from, side, px);
      drag.last = shell;
      show();
    },
    /** The handle let go: what it asked for is the person's. */
    resizeEnded() {
      drag = null;
      keep();
    },
    /** The drag taken away: the shell as it was grabbed. */
    resizeCancelled() {
      const from = drag?.last === shell ? drag.from : shell;
      drag = null;
      act(from);
    },
    /** Enter on a sidebar's handle: onto its rail or off it, at once. */
    foldSidebar(side: ShellSide, folded: boolean) {
      motion.finish();
      if (folded) act(dragged(shell, side, 0));
      else act(side === 'left' ? leftToggled(shell) : inspectorToggled(shell));
    },
    /** A double-click on a sidebar's handle: its default width. */
    resetSidebar(side: ShellSide) {
      motion.finish();
      act(reset(shell, side));
    },

    /**
     * ⌘B and the left sidebar's own toggle, through the planned motion:
     * the left sidebar's content is held at its width and faded (`leftHold`).
     * While it is still coming back from a loan the ask is for it open, as it
     * will be: it isn't there yet to be hidden.
     */
    toggleSidebar() {
      if (!leftReturning) ease(leftToggled(shell), null);
    },

    /** ⌘⌥B and the Hide/Show controls: the sidebar's column to its rail and
     *  back. Beside an open editor only the column folds (`useListFold`), the
     *  editor staying; narrow, the sidebar collapses and hands the keyboard
     *  back to the task's Claude Code TUI. */
    toggleInspector() {
      if (!shell.task) return;
      if (inspectorRailed()) {
        showInspector(inspectorToggled(shell));
        return;
      }
      if (shell.expanded) {
        const fold = useListFold.getState();
        fold.setListFolded(!fold.listRailed);
        return;
      }
      const hadFocus = inspectorBody.current?.contains(document.activeElement) ?? false;
      ease(inspectorToggled(shell), { to: 'hidden' });
      // The sidebar's panes leave with it: the keyboard goes to the agent.
      if (hadFocus) requestAnimationFrame(() => deps.focusPane('agent'));
    },

    /**
     * The rail's clicks show the sidebar narrow (`terminal`: its drawer opened).
     * Hidden expanded, it goes narrow behind the rail first, and the left
     * sidebar's return joins the show's ease.
     */
    showInspectorNarrow({ terminal }: { terminal: boolean }) {
      if (!inspectorRailed()) return;
      if (shell.expanded) actions.narrowEditor();
      showInspector(shownNarrow(shell), terminal);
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
      if (panel.isCollapsed()) deps.expandShellDrawer(panel);
      else panel.collapse();
    },

    /** The task's terminal drawer open: a railed sidebar shows narrow with it, as the rail's Terminal does. */
    showShellDrawer() {
      if (inspectorRailed()) {
        actions.showInspectorNarrow({ terminal: true });
        return;
      }
      openDrawer();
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
          inspectorOpen();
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
    editorShown: () => shell.expanded && inspectorOpen(),
  };

  const refs = { shellDrawerPanel, inspectorBody };

  /** The active task, its file `dashctl show`n and still to come on screen
   *  (its nonce), and whether the task sidebar shows its editor expanded
   *  (out of its rail). */
  const selectShowing = () => {
    const task = selectActiveTask(useProjects.getState());
    const { expanded, shown, motion } = get();
    return {
      taskId: task?.id ?? null,
      cwd: task?.path ?? null,
      pending: task ? pendingShow(task.id) : null,
      onScreen: expanded && (!shown.inspectorRailed || motion !== null),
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
      actions.showInspectorNarrow({ terminal: false });
      // An agent's show is an editor open, so it keeps the planned motion even
      // right after a switch landed narrow.
      useEditors.getState().open({ cwd, filePath: '' });
    });

  /** Watches the active task's editor and mode, the window, and a shown file coming on
   *  screen. */
  const module = (next: LayoutDeps): StoreModule => ({
    name: 'layout',
    after: ['projects', 'editor', 'review'],
    init({ add }) {
      deps = next;
      // The shell fills the window.
      const groupPx = window.innerWidth;
      shell = { ...INITIAL, ...loadShell(groupPx), groupPx, ...selectShown() };
      saved = shell;
      if (shell.expanded)
        shell = { ...shell, editorPx: deps.editorWidthPx(EDITOR_DEFAULT_COLUMNS) };
      show();
      add(
        onSelect(anyOf(useProjects, useEditors), selectShown, shownChanged, {
          equals: shallowEqual,
        }),
      );
      add(
        onSelect(anyOf(useProjects, useEditorTabs, useLayout), selectShowing, showingChanged, {
          equals: shallowEqual,
          immediate: true,
        }),
      );
      // Review mode's column has a least of its own, its tabs as wide or not.
      add(onSelect(anyOf(useProjects, useReviewModes), reviewing, situateInspector));
      const onResize = () => {
        if (window.innerWidth === shell.groupPx) return;
        // A window being dragged takes no ease.
        motion.finish();
        situate({ groupPx: window.innerWidth });
      };
      window.addEventListener('resize', onResize);
      add(() => window.removeEventListener('resize', onResize));
      add(() => {
        motion.stop();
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
