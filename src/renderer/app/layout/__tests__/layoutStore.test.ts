import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { runInit } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useEditors, useEditorTabs, useListFold } from '@renderer/features/editor';
import { useSettings } from '@renderer/state/settings';
import { SIDEBAR_GUTTER_PX, viewRowMinPx } from '@renderer/features/inspector';
import { LEFT_SIDEBAR_DEFAULT_PCT, LEFT_SIDEBAR_MIN_PX } from '@renderer/features/sidebar';
import { RAIL_PX } from '@renderer/ui/components';
import { type GroupImperativeHandle, type PanelImperativeHandle } from '@renderer/ui/primitives';
import {
  createLayout,
  INSPECTOR_MAX_PCT,
  inspectorMinSize,
  sidebarMinSize,
  INSPECTOR_MIN_PCT,
  type Layout,
} from '../layoutStore';
import { LEFT_SIDEBAR_MAX_PCT, MAIN_MIN_PX } from '../shellFit';

/*
 * The shell's layout, against fake panels: the task sidebar's states
 * (collapsed, narrow, expanded) and the moves between them, the widths each
 * keeps, and the least widths its view rows ask for. The panels model the
 * library only as far as the layout reads it: a size in % of the shell, a
 * rail when collapsed, `resize` opening a collapsed panel, and the shell's
 * layout reported once per completed change.
 */

vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const GROUP_PX = 1278;
const px = (pct: number) => (pct / 100) * GROUP_PX;
const pctOf = (width: number) => (width / GROUP_PX) * 100;
/** The window's width now, which the library's shares are of; a fake panel's
 *  own `pct` stays of `GROUP_PX`, so it reads as one width throughout. */
const windowPx = () => (window as { innerWidth: number }).innerWidth;

/**
 * A panel as the layout drives it, and as react-resizable-panels (4.24)
 * hands it over: its ref fires with a stub (`stub`: no size, never
 * collapsed, moves ignored) whose methods go live in a later layout effect
 * of the same commit; unmounted (`dead`), every call throws. `domPx`: its
 * element's width while that lags its layout (until the next render), which
 * `getSize().inPixels` reads. `expand` opens the app sidebar at its least,
 * as the library does with no width of its own to go back to.
 */
class FakePanel {
  collapsed: boolean;
  pct: number;
  domPx: number | undefined;
  resizes: string[] = [];
  phase: 'stub' | 'live' | 'dead' = 'live';
  constructor(pct: number, collapsed = false) {
    this.pct = pct;
    this.collapsed = collapsed;
  }
  private check() {
    if (this.phase === 'dead') throw new Error('Panel constraints not found');
    return this.phase === 'live';
  }
  getSize() {
    if (!this.check()) return { asPercentage: 0, inPixels: 0 };
    const width = this.collapsed ? RAIL_PX : px(this.pct);
    return { asPercentage: (width / windowPx()) * 100, inPixels: this.domPx ?? width };
  }
  isCollapsed = () => this.check() && this.collapsed;
  collapse = () => {
    if (!this.check() || this.collapsed) return;
    this.collapsed = true;
    this.report();
  };
  expand = () => {
    if (!this.check() || !this.collapsed) return;
    this.collapsed = false;
    if (this === left) this.pct = pctOf(sidebarMinSize(state()));
    this.report();
  };
  resize = (size: string) => {
    if (!this.check()) return;
    this.resizes.push(size);
    this.pct = pctOf((parseFloat(size) / 100) * windowPx());
    this.collapsed = false;
    if (this === left) giveWay(inspector);
    if (this === inspector) giveWay(left);
    this.report();
  };
  private report() {
    if (this === left || this === inspector) reportShell();
  }
  get handle() {
    return this as unknown as PanelImperativeHandle;
  }
}

/** The shell's layout, % of the window, the centre the rest; an unmounted
 *  task sidebar is not in it. */
function shellShares(): Record<string, number> {
  const sidebar = left.getSize().asPercentage;
  if (inspector.phase === 'dead') return { sidebar, main: 100 - sidebar };
  const changes = inspector.getSize().asPercentage;
  return { sidebar, main: 100 - sidebar - changes, changes };
}

/** The layout last asked of the library. */
let asked: Record<string, number>;
/** The group's report of a completed change: one somebody asked for, unless
 *  `requested` says what was asked before it. */
function reportShell(requested = shellShares()) {
  asked = requested;
  const shown = shellShares();
  const report = () => layout.actions.shellLayoutChanged(shown, { requestedLayout: requested });
  if (heldReports) heldReports.push(report);
  else report();
}

let heldReports: (() => void)[] | null = null;
/** The library's own ResizeObserver running `callback`: it holds the reports
 *  of what is asked in it back until it ends. */
const inObserver = (callback: () => void) => {
  const held: (() => void)[] = [];
  heldReports = held;
  callback();
  heldReports = null;
  for (const report of held) report();
};

/** The room a widened sidebar takes past the centre's least comes from the other one. */
function giveWay(other: FakePanel) {
  if (inspector.phase === 'dead' || left.phase === 'dead' || other.collapsed) return;
  const over =
    left.getSize().asPercentage +
    inspector.getSize().asPercentage -
    100 +
    (MAIN_MIN_PX / windowPx()) * 100;
  if (over > 0) other.pct -= pctOf((over / 100) * windowPx());
}

/** The app sidebar dragged by its handle to `width`, let go there. */
const dragLeft = (width: number) => {
  left.collapsed = false;
  left.pct = pctOf(width);
  reportShell();
};

/** The task sidebar dragged by its handle to `width`, let go there. */
const dragInspector = (width: number) => {
  inspector.pct = pctOf(width);
  giveWay(left);
  reportShell();
};

/** The shell's group over the fake panels: its layout in % of the window, a
 *  sidebar set to its rail's share collapsed. */
function fakeGroup() {
  const place = (panel: FakePanel, pct: number) => {
    const width = (pct / 100) * windowPx();
    panel.collapsed = Math.abs(width - RAIL_PX) < 1;
    if (!panel.collapsed) panel.pct = pctOf(width);
  };
  return {
    getLayout: shellShares,
    setLayout: (layout: { sidebar: number; changes?: number }) => {
      place(left, layout.sidebar);
      if (layout.changes !== undefined) place(inspector, layout.changes);
      reportShell();
      return layout;
    },
  } as unknown as GroupImperativeHandle;
}

/** A frame's body in the shell; `listPx`: the split's list panel, if split. */
function body(listPx: () => number | undefined) {
  return {
    closest: () => ({ clientWidth: windowPx() }),
    querySelector: (sel: string) => {
      const width = listPx();
      return sel.includes('list') && width !== undefined
        ? { getBoundingClientRect: () => ({ width }) }
        : null;
    },
    contains: () => false,
  } as unknown as HTMLDivElement;
}

const task = { id: 't1', projectId: 'p1', name: 't1', path: '/w/t1' } as Task;
let storage: Map<string, string>;
let reducedMotion = false;
let layout: Layout;
let focusDrawer: ReturnType<typeof vi.fn<(taskId: string) => void>>;
let left: FakePanel;
let inspector: FakePanel;
let stop: () => void;

let resizeListeners: Set<() => void>;
/** The window resized to `width`, as the browser tells the page, and the two frames after. */
const resizeWindow = async (width: number) => {
  (window as { innerWidth: number }).innerWidth = width;
  for (const fn of resizeListeners) fn();
  await vi.advanceTimersByTimeAsync(40);
};

/** The window's edge dragged to `width`: the library fits the layout last asked
 *  for to it, each sidebar within its bounds or on its rail, before the fit. */
const dragWindow = async (width: number) => {
  (window as { innerWidth: number }).innerWidth = width;
  for (const fn of resizeListeners) fn();
  const lay = (panel: FakePanel, share: number, least: number, mostPct: number) => {
    const want = (share / 100) * width;
    panel.collapsed = want < (RAIL_PX + least) / 2;
    if (!panel.collapsed) {
      panel.pct = pctOf(Math.min((mostPct / 100) * width, Math.max(least, want)));
    }
  };
  lay(left, asked.sidebar ?? 0, sidebarMinSize(state()), LEFT_SIDEBAR_MAX_PCT);
  if (inspector.phase !== 'dead') {
    lay(
      inspector,
      asked.changes ?? 0,
      viewRowMinPx(state().inspectorTabsPx ?? 0),
      INSPECTOR_MAX_PCT,
    );
    // The centre's least comes from the panels in their order.
    let over = px(left.pct) + MAIN_MIN_PX + px(inspector.pct) - width;
    if (over > 0 && !left.collapsed && !inspector.collapsed) {
      const give = Math.min(over, px(left.pct) - sidebarMinSize(state()));
      left.pct -= pctOf(give);
      over -= give;
      inspector.pct -= pctOf(over);
    }
  }
  reportShell(asked);
  await vi.advanceTimersByTimeAsync(40);
};

/** The split's list, as wide as the narrow column (it is while expanded). */
let listPx: number | undefined;

function mount(opts: { inspectorCollapsed?: boolean; inspectorMounted?: boolean } = {}) {
  left = new FakePanel(pctOf(240));
  inspector = new FakePanel(26, opts.inspectorCollapsed);
  layout.refs.sidebarPanel.current = left.handle;
  layout.refs.shellGroup(fakeGroup());
  layout.refs.sidebarBody.current = body(() => undefined);
  layout.refs.inspectorBody.current = body(() => listPx);
  if (opts.inspectorMounted === false) inspector.phase = 'dead';
  else layout.refs.inspectorPanel(inspector.handle);
  reportShell();
}

/** The task sidebar dragged shut by its handle: the one way it goes behind its
 *  rail while expanded (the toggle there folds only its column). */
const dragShut = () => {
  inspector.collapse();
  layout.actions.inspectorCollapsed();
};

/** Every timer and frame of a planned motion, to its end. */
const settle = () => vi.advanceTimersByTimeAsync(2000);
/** The editor's chunk load, as the layout asks for it: loaded at once by default. */
let loadEditor: () => Promise<unknown>;
/** A chunk load that ends when the test says (`resolve`, `reject`). */
const pendingLoad = () => {
  let resolve = () => {};
  let reject = () => {};
  const loading = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = () => fail(new Error('chunk failed'));
  });
  loadEditor = () => loading;
  return { resolve, reject };
};
const state = () => layout.useLayout.getState();
const stored = () => JSON.parse(storage.get('dash:inspector-widths') ?? '{}');

beforeEach(() => {
  vi.useFakeTimers();
  storage = new Map();
  reducedMotion = false;
  resizeListeners = new Set();
  vi.stubGlobal('window', {
    innerWidth: GROUP_PX,
    addEventListener: (type: string, fn: () => void) =>
      type === 'resize' && resizeListeners.add(fn),
    removeEventListener: (type: string, fn: () => void) => resizeListeners.delete(fn),
    matchMedia: () => ({ matches: reducedMotion }),
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  });
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  useEditors.setState({ byCwd: {} });
  useProjects.setState({
    tasksByProject: { p1: [task] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  layout = createLayout();
  listPx = undefined;
  loadEditor = () => Promise.resolve();
  focusDrawer = vi.fn();
  stop = runInit(layout.module(deps()).init);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The browser-only parts, as fakes. */
function deps() {
  return {
    focusPane: vi.fn(),
    healFocus: vi.fn(),
    focusDrawer,
    expandShellDrawer: (d: PanelImperativeHandle) => d.expand(),
    loadEditor: () => loadEditor(),
    // With the 26% list and its gutter, an expanded default of half the window.
    editorWidthPx: () => GROUP_PX * 0.24 - 8,
  };
}

const openFile = () => {
  useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
  // The split mounts with the expanding render, its list at the narrow width.
  listPx = px(26);
};

describe('least widths', () => {
  it("the app sidebar's least width is the max of its floor and its view row", () => {
    expect(sidebarMinSize(state())).toBe(LEFT_SIDEBAR_MIN_PX);
    layout.actions.setSidebarTabsPx(100);
    expect(sidebarMinSize(state())).toBe(LEFT_SIDEBAR_MIN_PX);
    layout.actions.setSidebarTabsPx(200);
    expect(sidebarMinSize(state())).toBe(200 + 70);
  });

  it("the inspector's min width is its floor share until its tabs measure, then its view row's", () => {
    expect(inspectorMinSize(state())).toBe(`${INSPECTOR_MIN_PCT}%`);
    layout.actions.setInspectorTabsPx(180);
    expect(inspectorMinSize(state())).toBe(viewRowMinPx(180));
  });
});

describe('a window narrowed', () => {
  // Each sidebar's least open width, measured: the app sidebar's floor, the task sidebar's view row.
  const fitMount = () => {
    mount();
    layout.actions.setInspectorTabsPx(180);
  };
  // Open, the app sidebar also needs its least within its widest share.
  const bothOpenPx = () =>
    Math.max(
      LEFT_SIDEBAR_MIN_PX + MAIN_MIN_PX + viewRowMinPx(180),
      Math.ceil(LEFT_SIDEBAR_MIN_PX / (LEFT_SIDEBAR_MAX_PCT / 100)),
    );
  const leftRailedPx = () => RAIL_PX + MAIN_MIN_PX + viewRowMinPx(180);
  const railed = () => [left.collapsed, inspector.collapsed];

  it('puts the app sidebar on its rail first, then the task sidebar, and gives both back widening', async () => {
    fitMount();
    await resizeWindow(bothOpenPx() - 1);
    expect(railed()).toEqual([true, false]);
    await resizeWindow(leftRailedPx() - 1);
    expect(railed()).toEqual([true, true]);
    await resizeWindow(leftRailedPx());
    expect(railed()).toEqual([true, false]);
    await resizeWindow(bothOpenPx());
    expect(railed()).toEqual([false, false]);
  });

  it('gives back nothing the user put on its rail themselves', async () => {
    fitMount();
    await resizeWindow(bothOpenPx() - 1);
    layout.actions.toggleSidebar();
    await settle();
    layout.actions.toggleSidebar();
    await settle();
    await resizeWindow(GROUP_PX);
    expect(left.collapsed).toBe(true);
  });

  it('puts on its rail an app sidebar the panel library left open under its least', async () => {
    fitMount();
    left.pct = pctOf(140);
    await resizeWindow(500);
    expect(railed()).toEqual([true, true]);
  });

  it('gives back a sidebar the panel library put on its rail as the window narrowed', async () => {
    fitMount();
    (window as { innerWidth: number }).innerWidth = bothOpenPx() - 1;
    for (const fn of resizeListeners) fn();
    // The library's own clamp, in its ResizeObserver, before the fit.
    left.collapse();
    layout.actions.sidebarCollapsed();
    await vi.advanceTimersByTimeAsync(40);
    await resizeWindow(GROUP_PX);
    expect(left.collapsed).toBe(false);
  });

  it('gives back the app sidebar at the width the person last gave it, not the one the last fit saw', async () => {
    fitMount();
    await settle();
    dragLeft(300);
    (window as { innerWidth: number }).innerWidth = 500;
    for (const fn of resizeListeners) fn();
    // The library's own clamp comes before the fit: narrower, though not asked for.
    left.pct = pctOf(140);
    reportShell(asked);
    await vi.advanceTimersByTimeAsync(40);
    expect(left.collapsed).toBe(true);
    await resizeWindow(GROUP_PX);
    expect(left.collapsed).toBe(false);
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });

  describe('gives the task sidebar back the width it had, whatever a narrower window made of it', () => {
    /** The window's edge dragged there a step at a time, the task sidebar's
     *  panel telling of its rail as it crosses it. */
    const dragWindowTo = async (to: number) => {
      const step = to < window.innerWidth ? -25 : 25;
      while (window.innerWidth !== to) {
        const was = inspector.collapsed;
        const next = window.innerWidth + step;
        await dragWindow(step < 0 ? Math.max(to, next) : Math.min(to, next));
        if (inspector.collapsed && !was) layout.actions.inspectorCollapsed();
        if (!inspector.collapsed && was) layout.actions.inspectorExpanded({ mount: false });
        await vi.advanceTimersByTimeAsync(400);
      }
    };
    /** `pct` of `GROUP_PX`, as a share of a window `width` wide. */
    const asPctOfWindow = (pct: number, width: number) => (px(pct) / width) * 100;
    const expectWidth = (width: number) => {
      expect(railed()).toEqual([false, false]);
      expect(Math.abs(px(inspector.pct) - width)).toBeLessThanOrEqual(1);
    };

    it.each([
      ['only the app sidebar went to its rail', () => leftRailedPx() + 10, [true, false]],
      ['both went to their rails', () => 500, [true, true]],
    ])('once %s', async (_, narrow, rails) => {
      fitMount();
      await settle();
      const width = px(inspector.pct);
      // Twice: a share a little off each time would grow.
      for (let i = 0; i < 2; i++) {
        await dragWindowTo(narrow());
        expect(railed()).toEqual(rails);
        await dragWindowTo(GROUP_PX);
        expectWidth(width);
      }
    });

    // The second is over the share a show brings a narrow sidebar back at.
    it.each([450, 640])('the one the person dragged it to (%i px)', async (width) => {
      fitMount();
      await settle();
      dragInspector(width);
      await dragWindowTo(500);
      expect(railed()).toEqual([true, true]);
      await dragWindowTo(GROUP_PX);
      expectWidth(width);
    });

    it('and a show after it is a show again, where the library opened it before the fit', async () => {
      fitMount();
      await settle();
      dragInspector(450);
      await dragWindowTo(500);
      // Widened at once, the rail's share is wide enough for the library to open it.
      (window as { innerWidth: number }).innerWidth = GROUP_PX;
      for (const fn of resizeListeners) fn();
      inspector.collapsed = false;
      inspector.pct = pctOf(viewRowMinPx(180));
      reportShell(asked);
      layout.actions.inspectorExpanded({ mount: false });
      await settle();
      expectWidth(450);
      dragShut();
      inspector.collapsed = false;
      dragInspector(640);
      layout.actions.inspectorExpanded({ mount: false });
      await settle();
      expect(px(inspector.pct)).toBeCloseTo(px(26), 0);
    });

    it('the one Dash last asked for, not an earlier drag', async () => {
      fitMount();
      await settle();
      const narrow = px(26);
      dragInspector(450);
      openFile();
      await settle();
      layout.actions.closeEditor(task.path);
      await settle();
      expectWidth(narrow);
      await dragWindowTo(500);
      await dragWindowTo(GROUP_PX);
      expectWidth(narrow);
    });

    it('its own, with the app sidebar dragged while the window clamps it', async () => {
      fitMount();
      await settle();
      const width = px(inspector.pct);
      await dragWindowTo(bothOpenPx() + 5);
      expect(px(inspector.pct)).toBeCloseTo(viewRowMinPx(180), 0);
      dragLeft(LEFT_SIDEBAR_MIN_PX + 3);
      await dragWindowTo(GROUP_PX);
      expectWidth(width);
    });

    it('on a task opened after the window was widened on the project page', async () => {
      fitMount();
      await settle();
      const width = px(inspector.pct);
      await dragWindowTo(leftRailedPx() + 10);
      const share = inspector.pct;
      useProjects.setState({ activeTaskId: null });
      layout.refs.inspectorPanel(null);
      inspector.phase = 'dead';
      reportShell();
      await dragWindowTo(GROUP_PX);
      useProjects.setState({ activeTaskId: 't1' });
      // The library lays the task's set out as it last was.
      inspector = new FakePanel(
        pctOf((asPctOfWindow(share, leftRailedPx() + 10) / 100) * GROUP_PX),
      );
      layout.refs.inspectorPanel(inspector.handle);
      reportShell();
      await settle();
      expectWidth(width);
    });

    it('once a motion the window was widened in ends', async () => {
      fitMount();
      await settle();
      const width = px(inspector.pct);
      await dragWindowTo(leftRailedPx() + 10);
      await dragWindowTo(bothOpenPx());
      layout.actions.toggleSidebar();
      await vi.advanceTimersByTimeAsync(300);
      layout.actions.sidebarCollapsed();
      await dragWindow(GROUP_PX);
      await settle();
      expect(Math.abs(px(inspector.pct) - width)).toBeLessThanOrEqual(1);
    });

    it('its narrow one, if its editor closed behind the rail', async () => {
      fitMount();
      const width = px(inspector.pct);
      openFile();
      await settle();
      await dragWindowTo(500);
      expect(inspector.collapsed).toBe(true);
      layout.actions.closeEditor(task.path);
      await settle();
      await dragWindowTo(GROUP_PX);
      expect(Math.abs(px(inspector.pct) - width)).toBeLessThanOrEqual(1);
    });

    describe('the one of the mode it is in', () => {
      const other = { id: 't2', projectId: 'p1', name: 't2', path: '/w/t2' } as Task;
      // What was last asked of the task's set of panels, which the library keeps.
      let taskSetAsked: Record<string, number>;
      /** To the project page, its set of panels without a task sidebar. */
      const leaveTask = () => {
        taskSetAsked = asked;
        useProjects.setState({ activeTaskId: null });
        layout.refs.inspectorPanel(null);
        inspector.phase = 'dead';
        reportShell();
      };
      /** `id` opened from the project page, its sidebar as the library lays it out. */
      const openTask = async (id: string, panel: FakePanel) => {
        useProjects.setState({ activeTaskId: id });
        inspector = panel;
        layout.refs.inspectorPanel(inspector.handle);
        reportShell(taskSetAsked);
        // Past the mount's own microtasks: a panel reports a frame later.
        await vi.advanceTimersByTimeAsync(16);
        if (inspector.collapsed) layout.actions.inspectorCollapsed();
        else layout.actions.inspectorExpanded({ mount: true });
        await settle();
      };
      const expectPx = (width: number) => {
        expect(inspector.collapsed).toBe(false);
        expect(Math.abs(px(inspector.pct) - width)).toBeLessThanOrEqual(1);
      };
      beforeEach(async () => {
        useProjects.setState({ tasksByProject: { p1: [task, other] } });
        fitMount();
        await settle();
      });

      it("narrow, on a task with no editor opened after another's expanded one, and keeps it", async () => {
        openFile();
        await settle();
        await dragWindowTo(500);
        leaveTask();
        await openTask('t2', new FakePanel(26, true));
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(px(26));
        layout.actions.toggleInspector();
        await settle();
        expect(px(stored().narrow)).toBeCloseTo(px(26), -0.5);
      });

      it("narrow, on such a task opened with its sidebar open at the other's clamped share", async () => {
        openFile();
        await settle();
        await dragWindowTo(900);
        leaveTask();
        await openTask('t2', new FakePanel(pctOf(0.35 * 900)));
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(px(26));
      });

      it('expanded, on a task opened again in a window with no room for it', async () => {
        openFile();
        await settle();
        const width = px(inspector.pct);
        await dragWindowTo(500);
        leaveTask();
        await openTask('t1', new FakePanel(26, true));
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(width);
      });

      it('expanded, on a task first opened in a window with no room for it: as in a wide one', async () => {
        await dragWindowTo(500);
        leaveTask();
        useEditors.getState().open({ cwd: other.path, filePath: 'a.ts' });
        await openTask('t2', new FakePanel(26, true));
        await dragWindowTo(GROUP_PX);
        await settle();
        // Twice the narrow column and its gutter: the list is at most half the split.
        expectPx(2 * px(26) + 8);
      });

      it('expanded, at the width a show brought it back at', async () => {
        openFile();
        await settle();
        const before = px(inspector.pct);
        dragShut();
        await settle();
        layout.actions.toggleInspector();
        await settle();
        const shown = px(inspector.pct);
        expect(before - shown).toBeGreaterThan(50);
        await dragWindowTo(900);
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(shown);
      });

      it('expanded, at the width the app sidebar left it as it opened', async () => {
        openFile();
        await settle();
        const before = px(inspector.pct);
        layout.actions.toggleSidebar();
        await settle();
        const left = px(inspector.pct);
        expect(before - left).toBeGreaterThan(50);
        await dragWindowTo(900);
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(left);
      });

      it('expanded, on a task whose editor was to show before the first task sidebar mounted', async () => {
        stop();
        layout = createLayout();
        useProjects.setState({ activeTaskId: null });
        stop = runInit(layout.module(deps()).init);
        mount({ inspectorMounted: false });
        layout.actions.setInspectorTabsPx(180);
        await settle();
        await dragWindowTo(1000);
        useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
        // The layout an earlier run saved for the task's set: a narrow sidebar.
        const saved = new FakePanel(pctOf(0.26 * 1000));
        taskSetAsked = { sidebar: 24, main: 50, changes: 26 };
        await openTask('t1', saved);
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(2 * px(26) + 8);
      });

      it('expanded, without the room of an app sidebar opened again on the project page', async () => {
        openFile();
        await settle();
        leaveTask();
        await settle();
        layout.actions.toggleSidebar();
        await settle();
        expect(left.collapsed).toBe(false);
        await dragWindowTo(1000);
        await openTask('t1', new FakePanel(pctOf(400)));
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(2 * px(26) + 8);
      });

      it('expanded, at the width the person dragged it to', async () => {
        openFile();
        await settle();
        dragInspector(600);
        await dragWindowTo(900);
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(600);
      });

      it('narrow, at the width a too wide show was brought back to', async () => {
        dragShut();
        inspector.collapsed = false;
        dragInspector(640);
        layout.actions.inspectorExpanded({ mount: false });
        await settle();
        expectPx(px(26));
        await dragWindowTo(900);
        await dragWindowTo(GROUP_PX);
        await settle();
        expectPx(px(26));
      });

      it('and a wide show after it is a show again', async () => {
        await dragWindowTo(500);
        await dragWindowTo(GROUP_PX);
        await settle();
        dragShut();
        inspector.collapsed = false;
        dragInspector(640);
        layout.actions.inspectorExpanded({ mount: false });
        await settle();
        expectPx(px(26));
      });
    });
  });

  it('leaves the task sidebar where a move left it, with no window resized', async () => {
    fitMount();
    await settle();
    dragInspector(450);
    // The app sidebar's toggle ends in a fit; the panel gave room meanwhile.
    inspector.pct = pctOf(400);
    layout.actions.toggleSidebar();
    await vi.advanceTimersByTimeAsync(300);
    layout.actions.sidebarCollapsed();
    await settle();
    expect(px(inspector.pct)).toBeCloseTo(400, 1);
  });

  describe('keeps the width the person gave the app sidebar, whatever a narrower window clamped it to', () => {
    beforeEach(async () => {
      fitMount();
      await settle();
      dragLeft(300);
    });
    /** Within the pixel a fit leaves alone. */
    const expectWidth = () => {
      expect(left.collapsed).toBe(false);
      expect(Math.abs(px(left.pct) - 300)).toBeLessThanOrEqual(1);
      expect(Number(storage.get('dash:sidebar-width'))).toBeCloseTo(pctOf(300), 3);
    };

    it('narrowed and widened a step at a time', async () => {
      for (let width = GROUP_PX; width > 500; width -= 25) await dragWindow(width);
      expect(railed()).toEqual([true, true]);
      for (let width = 500; width < GROUP_PX; width += 25) await dragWindow(width);
      await dragWindow(GROUP_PX);
      expectWidth();
    });

    it('narrowed until it is taken, given back while still clamped, and widened', async () => {
      await dragWindow(bothOpenPx() - 1);
      expect(left.collapsed).toBe(true);
      await dragWindow(950);
      expect(px(left.pct)).toBeCloseTo(LEFT_SIDEBAR_MIN_PX, 0);
      await dragWindow(GROUP_PX);
      expectWidth();
    });

    it.each([
      ['the task sidebar', () => layout.actions.toggleInspector()],
      ['the app sidebar', () => layout.actions.toggleSidebar()],
    ])('with %s hidden and shown while it is clamped', async (_, toggle) => {
      await dragWindow(1000);
      expect(px(left.pct)).toBeCloseTo(LEFT_SIDEBAR_MIN_PX, 0);
      toggle();
      await settle();
      toggle();
      await settle();
      expect(railed()).toEqual([false, false]);
      await dragWindow(GROUP_PX);
      expectWidth();
    });

    it('with the task left for the project page while it is clamped', async () => {
      await dragWindow(1000);
      useProjects.setState({ activeTaskId: null });
      layout.refs.inspectorPanel(null);
      inspector.phase = 'dead';
      // The project page's own layout, asked for at another share.
      const own = { sidebar: 18.8, main: 81.2 };
      left.pct = pctOf(LEFT_SIDEBAR_MIN_PX);
      reportShell(own);
      await settle();
      await dragWindow(GROUP_PX);
      expectWidth();
    });
  });

  it('a window narrowed and widened gives back a wide task sidebar as it was, the app sidebar taking none of it', async () => {
    fitMount();
    await settle();
    dragLeft(300);
    dragInspector(GROUP_PX - 300 - 300);
    await dragWindow(1100);
    await dragWindow(GROUP_PX);
    expect(px(inspector.pct)).toBeCloseTo(GROUP_PX - 300 - 300, 1);
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });

  it('a task sidebar shown in a narrowed window keeps the width it eased to', async () => {
    fitMount();
    await settle();
    dragLeft(340);
    dragInspector(600);
    layout.actions.toggleInspector();
    await settle();
    await dragWindow(1000);
    layout.actions.toggleInspector();
    await settle();
    // The panel's own report of the show, whose ease ends in a fit.
    layout.actions.inspectorExpanded({ mount: false });
    await settle();
    expect(px(inspector.pct)).toBeCloseTo((600 / GROUP_PX) * 1000, 1);
  });

  it("the task sidebar's handle drawn over the app sidebar's room leaves the app sidebar its width", async () => {
    mount();
    await settle();
    dragLeft(320);
    dragInspector(GROUP_PX - MAIN_MIN_PX - 270);
    expect(px(left.pct)).toBeCloseTo(270, 1);
    expect(Number(storage.get('dash:sidebar-width'))).toBeCloseTo(pctOf(320), 3);
  });

  it("the task sidebar's handle drawn in a window that clamps the app sidebar leaves the app sidebar its width", async () => {
    fitMount();
    await settle();
    dragLeft(300);
    await dragWindow(1000);
    // The library asks for the app sidebar as it shows, clamped.
    dragInspector(300);
    expect(Number(storage.get('dash:sidebar-width'))).toBeCloseTo(pctOf(300), 3);
  });

  it('with no width kept yet, an app sidebar opened in a narrow window is at its default once it widens', async () => {
    mount();
    left.collapsed = true;
    storage.delete('dash:sidebar-width');
    stop();
    layout = createLayout();
    stop = runInit(layout.module(deps()).init);
    layout.refs.sidebarPanel.current = left.handle;
    layout.refs.shellGroup(fakeGroup());
    layout.refs.inspectorPanel(inspector.handle);
    reportShell();
    layout.actions.setInspectorTabsPx(180);
    await settle();
    await dragWindow(1000);
    layout.actions.toggleSidebar();
    await settle();
    await dragWindow(950);
    expect(storage.has('dash:sidebar-width')).toBe(false);
    await dragWindow(GROUP_PX);
    expect(left.collapsed).toBe(false);
    const defaultPx = Math.max(LEFT_SIDEBAR_MIN_PX, px(LEFT_SIDEBAR_DEFAULT_PCT));
    expect(Math.abs(px(left.pct) - defaultPx)).toBeLessThanOrEqual(1);
  });

  it("a task sidebar taking its own width as it opens doesn't make the room it takes the app sidebar's width", async () => {
    mount();
    openFile();
    await settle();
    layout.actions.toggleSidebar();
    await settle();
    dragLeft(350);
    // Shut expanded, gone narrow behind its rail, and drawn out again.
    dragShut();
    await settle();
    layout.actions.narrowEditor();
    await settle();
    storage.set('dash:inspector-widths', JSON.stringify({ narrow: 55 }));
    inspector.collapsed = false;
    inspector.pct = 26;
    reportShell();
    inObserver(() => layout.actions.inspectorExpanded({ mount: false }));
    await settle();
    expect(inspector.resizes.at(-1)).toBe('55%');
    expect(Number(storage.get('dash:sidebar-width'))).toBeCloseTo(pctOf(350), 3);
  });

  it('a fit leaves an app sidebar the person is still dragging where they have it', async () => {
    fitMount();
    await settle();
    left.collapsed = true;
    reportShell();
    // Drawn out of its rail and held: its panel reports the opening, the group nothing yet.
    left.collapsed = false;
    left.pct = pctOf(330);
    layout.actions.sidebarExpanded({ mount: false });
    await settle();
    expect(px(left.pct)).toBeCloseTo(330, 1);
  });

  it("a quit while narrow relaunches wide with the task sidebar at its width, not its rail's share", async () => {
    fitMount();
    const width = px(inspector.pct);
    await resizeWindow(leftRailedPx() - 1);
    expect(railed()).toEqual([true, true]);
    const { changes: railShare } = shellShares();
    stop();
    (window as { innerWidth: number }).innerWidth = GROUP_PX;
    layout = createLayout();
    stop = runInit(layout.module(deps()).init);
    layout.actions.setInspectorTabsPx(180);
    left = new FakePanel(pctOf(240));
    // The library opens a saved rail's share of a wider window at the least.
    inspector = new FakePanel(pctOf(viewRowMinPx(180)));
    layout.refs.sidebarPanel.current = left.handle;
    layout.refs.inspectorBody.current = body(() => listPx);
    layout.refs.inspectorPanel(inspector.handle);
    layout.refs.shellGroup(fakeGroup());
    reportShell({ ...shellShares(), changes: railShare! });
    await vi.advanceTimersByTimeAsync(40);
    expect(px(inspector.pct)).toBeCloseTo(width, 0);
  });

  it('a quit while narrow relaunches wide with the sidebars given back, the app sidebar at its width', async () => {
    fitMount();
    await settle();
    dragLeft(300);
    await resizeWindow(leftRailedPx() - 1);
    expect(railed()).toEqual([true, true]);
    expect(JSON.parse(storage.get('dash:shell-taken')!)).toEqual({ left: true, inspector: true });
    // Quit there; the next run opens wide on the layout and settings saved narrow.
    stop();
    (window as { innerWidth: number }).innerWidth = GROUP_PX;
    layout = createLayout();
    stop = runInit(layout.module(deps()).init);
    left = new FakePanel(pctOf(240), true);
    inspector = new FakePanel(26, true);
    layout.refs.sidebarPanel.current = left.handle;
    layout.refs.sidebarBody.current = body(() => undefined);
    layout.refs.inspectorBody.current = body(() => listPx);
    layout.refs.inspectorPanel(inspector.handle);
    layout.refs.shellGroup(fakeGroup());
    reportShell();
    await vi.advanceTimersByTimeAsync(40);
    expect(railed()).toEqual([false, false]);
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });

  describe('quit while narrow on a task, relaunched wide, the shell showing without the task until its list lands', () => {
    /** `leftRailed`: how the set without a task sidebar was saved. */
    const relaunch = async ({ leftRailed = false } = {}) => {
      fitMount();
      await resizeWindow(leftRailedPx() - 1);
      expect(railed()).toEqual([true, true]);
      stop();
      (window as { innerWidth: number }).innerWidth = GROUP_PX;
      useProjects.setState({ tasksByProject: {} });
      layout = createLayout();
      stop = runInit(layout.module(deps()).init);
      mount({ inspectorMounted: false });
      left.collapsed = leftRailed;
      if (leftRailed) layout.actions.sidebarCollapsed();
      else layout.actions.sidebarExpanded({ mount: true });
    };
    /** The list lands with the task: its own set, saved narrow, has both on their rails. */
    const landTask = async () => {
      useProjects.setState({ tasksByProject: { p1: [task] } });
      inspector = new FakePanel(26, true);
      layout.refs.inspectorPanel(inspector.handle);
      left.collapsed = true;
      layout.actions.sidebarCollapsed();
      await settle();
    };

    it.each([
      ['at once', 0],
      ['after the launch has fitted', 200],
    ])('gives both sidebars back, the list landing %s', async (_, ms) => {
      await relaunch();
      await vi.advanceTimersByTimeAsync(ms);
      await landTask();
      expect(railed()).toEqual([false, false]);
    });

    it('gives both back when the shell without the task had the app sidebar on its rail too', async () => {
      await relaunch({ leftRailed: true });
      await vi.advanceTimersByTimeAsync(200);
      expect(left.collapsed).toBe(false);
      // The panel's own report of the fit opening it.
      layout.actions.sidebarExpanded({ mount: false });
      await landTask();
      expect(railed()).toEqual([false, false]);
    });

    it('still folds the app sidebar as the window narrows, and gives it back, the list never landing', async () => {
      await relaunch();
      await vi.advanceTimersByTimeAsync(200);
      await resizeWindow(400);
      expect(left.collapsed).toBe(true);
      await resizeWindow(GROUP_PX);
      expect(left.collapsed).toBe(false);
    });

    it('gives back an app sidebar the library shut as the window narrowed meanwhile', async () => {
      await relaunch();
      await vi.advanceTimersByTimeAsync(200);
      (window as { innerWidth: number }).innerWidth = 400;
      for (const fn of resizeListeners) fn();
      // The library's own clamp, in its ResizeObserver, before the fit.
      left.collapse();
      layout.actions.sidebarCollapsed();
      await vi.advanceTimersByTimeAsync(40);
      await resizeWindow(GROUP_PX);
      expect(left.collapsed).toBe(false);
    });

    /** The person shuts the app sidebar, by its handle: its panel reports the collapse, and only that. */
    const shutByHandle = () => {
      left.collapse();
      layout.actions.sidebarCollapsed();
    };

    it('leaves on its rail an app sidebar the person shuts by its handle meanwhile', async () => {
      await relaunch();
      await vi.advanceTimersByTimeAsync(200);
      shutByHandle();
      // Past the fit its collapse asks for: nothing opens it under the pointer.
      await settle();
      expect(left.collapsed).toBe(true);
      await landTask();
      expect(railed()).toEqual([true, false]);
    });

    it('leaves it on its rail when the list lands while they still hold the handle', async () => {
      await relaunch();
      await vi.advanceTimersByTimeAsync(200);
      shutByHandle();
      await landTask();
      expect(railed()).toEqual([true, false]);
    });

    it('gives it back when the list lands without the task, then leaves it where the person puts it', async () => {
      await relaunch({ leftRailed: true });
      await settle();
      // Every project's tasks are in and it is in none: deselected.
      useProjects.setState({ tasksByProject: { p1: [] }, activeTaskId: null });
      await settle();
      expect(left.collapsed).toBe(false);
      shutByHandle();
      await settle();
      expect(left.collapsed).toBe(true);
    });
  });

  it('a sidebar the person put on its rail stays there on the next launch', async () => {
    fitMount();
    layout.actions.toggleSidebar();
    await settle();
    stop();
    layout = createLayout();
    stop = runInit(layout.module(deps()).init);
    left = new FakePanel(pctOf(240), true);
    layout.refs.sidebarPanel.current = left.handle;
    layout.refs.shellGroup(fakeGroup());
    await vi.advanceTimersByTimeAsync(40);
    expect(left.collapsed).toBe(true);
  });

  it('a resize during an ease is fitted once the ease ends', async () => {
    fitMount();
    layout.useLayout.setState({ sidebarAnimating: true });
    await resizeWindow(leftRailedPx() - 1);
    expect(railed()).toEqual([false, false]);
    // The panel's own callback as its ease lands.
    layout.actions.sidebarExpanded({ mount: false });
    await settle();
    expect(railed()).toEqual([true, true]);
  });

  it('a taken sidebar the library snaps open at its least comes back at its own width', async () => {
    fitMount();
    await resizeWindow(leftRailedPx() - 1);
    (window as { innerWidth: number }).innerWidth = GROUP_PX;
    for (const fn of resizeListeners) fn();
    // The library's clamp, widening: the rail snaps open at its least.
    inspector.collapsed = false;
    inspector.pct = pctOf(viewRowMinPx(180));
    layout.actions.inspectorExpanded({ mount: false });
    await vi.advanceTimersByTimeAsync(40);
    expect(inspector.pct).toBeCloseTo(26);
  });

  it('a taken task sidebar that mounts open as the task opens again comes back at its own width', async () => {
    fitMount();
    await resizeWindow(leftRailedPx() - 1);
    useProjects.setState({ activeTaskId: null });
    layout.refs.inspectorPanel(null);
    inspector.phase = 'dead';
    await resizeWindow(GROUP_PX);
    useProjects.setState({ activeTaskId: 't1' });
    // The panel mounts open at its least, and reports the expand on its
    // first resize.
    inspector = new FakePanel(pctOf(viewRowMinPx(180)));
    inspector.phase = 'stub';
    layout.refs.inspectorPanel(inspector.handle);
    inspector.phase = 'live';
    layout.actions.inspectorExpanded({ mount: true });
    await vi.advanceTimersByTimeAsync(40);
    expect(inspector.pct).toBeCloseTo(26);
  });

  it('closes nothing while everything fits', async () => {
    fitMount();
    await resizeWindow(bothOpenPx());
    expect(railed()).toEqual([false, false]);
  });
});

describe('narrow ⇄ expanded', () => {
  it('opening a file expands: held first, the list at the narrow width, then one ease', async () => {
    const chunk = pendingLoad();
    mount();
    openFile();
    expect(state().expanded).toBe(true);
    const held = state().motion!;
    expect(held).toMatchObject({ to: 'expanded', phase: 'held' });
    // The list keeps the narrow column's px inside the held width.
    expect(((held.listPct! / 100) * (held.width - 8)) | 0).toBe(px(26) | 0);
    // Nothing moves until the editor's chunk has loaded and frames settle.
    await vi.advanceTimersByTimeAsync(1000);
    expect(state().motionPhase).toBe('held');
    expect(left.collapsed).toBe(false);
    chunk.resolve();
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motionPhase).toBe('easing');
    expect(state()).toMatchObject({ taskSidebarAnimating: true, sidebarAnimating: true });
    expect(left.collapsed).toBe(true);
    expect(px(inspector.pct)).toBeCloseTo(held.width, 0);
    await settle();
    expect(state()).toMatchObject({
      motion: null,
      motionPhase: null,
      taskSidebarAnimating: false,
      sidebarAnimating: false,
    });
    // The narrow width it left is kept for going back.
    expect(stored().narrow).toBe(26);
  });

  it('an editor chunk that fails to load eases anyway', async () => {
    const chunk = pendingLoad();
    mount();
    openFile();
    chunk.reject();
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motionPhase).toBe('easing');
  });

  it('a motion cancelled while its chunk loads never eases when the chunk lands', async () => {
    const chunk = pendingLoad();
    mount();
    openFile();
    layout.actions.narrowEditor();
    chunk.resolve();
    await settle();
    expect(state().expanded).toBe(false);
    expect(left.collapsed).toBe(false);
  });

  it('going narrow (a double-click on the active view) eases to the list and gives the left sidebar back', async () => {
    mount();
    openFile();
    await settle();
    const expandedPct = inspector.pct;
    layout.actions.narrowEditor();
    expect(state().expanded).toBe(false);
    expect(state().motion).toMatchObject({ to: 'narrow', phase: 'held' });
    await settle();
    expect(left.collapsed).toBe(false);
    expect(inspector.pct).toBeCloseTo(26, 5);
    // The expanded width is kept without the room the left sidebar lent it.
    expect(stored().expanded).toBeCloseTo(expandedPct - (pctOf(240) - pctOf(RAIL_PX)), 5);
  });

  it('a file opened while closing the last editor eases keeps the editor, expanded', async () => {
    mount();
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motion).toMatchObject({ to: 'narrow', phase: 'easing' });
    openFile();
    await settle();
    expect(state().expanded).toBe(true);
    expect(useEditors.getState().byCwd[task.path]).toMatchObject({ hidden: false });
  });

  /** Close the editor and open a file again once the close is in `phase`. */
  const reopenWhile = async (phase: 'held' | 'easing') => {
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(phase === 'held' ? 0 : 300);
    expect(state().motionPhase).toBe(phase);
    openFile();
    await settle();
  };

  it.each([
    ['before the close eases', ['held']],
    ['while the close eases', ['easing']],
    ['before the close eases, twice over', ['held', 'held']],
    ['before the close eases, then while the next one does', ['held', 'easing']],
    ['while the close eases, then before the next one does', ['easing', 'held']],
  ] as const)(
    'a file opened again %s: the app sidebar stays lent and comes back with the last close',
    async (_, phases) => {
      mount();
      openFile();
      await settle();
      for (const phase of phases) {
        await reopenWhile(phase);
        expect(state().expanded).toBe(true);
        expect(left.collapsed).toBe(true);
      }
      layout.actions.closeEditor(task.path);
      await settle();
      expect(left.collapsed).toBe(false);
      expect(left.pct).toBeCloseTo(pctOf(240), 5);
    },
  );

  it.each([
    ['beside a folded column', () => layout.actions.toggleInspector()],
    ['behind the rail', () => dragShut()],
  ])(
    'a file opened again before a close %s eases: the app sidebar stays lent and comes back with the last close',
    async (_, putAway) => {
      mount();
      openFile();
      await settle();
      putAway();
      await settle();
      await reopenWhile('held');
      expect(left.collapsed).toBe(true);
      layout.actions.closeEditor(task.path);
      await settle();
      expect(left.collapsed).toBe(false);
    },
  );

  /** The last tab closed and a file opened again before the close eases, the
   *  split's list then where the plan put it. Returns the list's width (px). */
  const reopenBeforeEase = async () => {
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().motionPhase).toBe('held');
    useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
    const listPct = state().motion!.listPct!;
    await settle();
    listPx = (listPct / 100) * (px(inspector.pct) - SIDEBAR_GUTTER_PX);
    return listPx;
  };

  it('a file opened again before the close eases, twice over: the widths shown and saved stay', async () => {
    mount();
    openFile();
    await settle();
    const expandedPct = inspector.pct;
    for (let i = 0; i < 2; i++) {
      expect(await reopenBeforeEase()).toBeCloseTo(px(26), 5);
      expect(inspector.pct).toBeCloseTo(expandedPct, 5);
    }
    layout.actions.closeEditor(task.path);
    await settle();
    expect(inspector.pct).toBeCloseTo(26, 5);
    // The next expand saves the narrow width it leaves.
    openFile();
    await settle();
    expect(inspector.pct).toBeCloseTo(expandedPct, 5);
    expect(stored().narrow).toBeCloseTo(26, 5);
    expect(stored().expanded).toBeCloseTo(50, 1);
  });

  it('a file opened again before the close eases keeps the width the narrow column was dragged to', async () => {
    mount();
    inspector.pct = 30;
    openFile();
    listPx = px(30);
    await settle();
    expect(await reopenBeforeEase()).toBeCloseTo(px(30), 5);
  });

  it("a file opened again before the close eases keeps the width the split's list was dragged to", async () => {
    mount();
    openFile();
    await settle();
    listPx = px(30);
    expect(await reopenBeforeEase()).toBeCloseTo(px(30), 5);
    layout.actions.closeEditor(task.path);
    await settle();
    expect(inspector.pct).toBeCloseTo(30, 5);
  });

  it('a file opened again before a close beside a folded column eases: the list keeps its narrow width, not its rail', async () => {
    mount();
    openFile();
    await settle();
    layout.actions.toggleInspector();
    listPx = RAIL_PX;
    expect(await reopenBeforeEase()).toBeCloseTo(px(26), 5);
    useListFold.getState().setListFolded(false);
  });

  it('an app sidebar given back, then folded by its handle, stays folded through the next open and close', async () => {
    mount();
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await settle();
    expect(left.collapsed).toBe(false);
    left.collapse();
    layout.actions.sidebarCollapsed();
    await settle();
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await settle();
    expect(left.collapsed).toBe(true);
  });

  it('a double-click again expands from where it went narrow, at the kept expanded width', async () => {
    mount();
    openFile();
    await settle();
    const first = inspector.pct;
    layout.actions.narrowEditor();
    await settle();
    openFile();
    await settle();
    expect(inspector.pct).toBeCloseTo(first, 5);
    expect(left.collapsed).toBe(true);
  });

  it('a left sidebar toggled while expanded stays as the user left it on going narrow', async () => {
    mount();
    openFile();
    await settle();
    layout.actions.toggleSidebar();
    await settle();
    expect(left.collapsed).toBe(false);
    layout.actions.toggleSidebar();
    await settle();
    expect(left.collapsed).toBe(true);
    layout.actions.narrowEditor();
    await settle();
    expect(left.collapsed).toBe(true);
  });

  it('the expanded width is planned from storage: what an earlier run kept', async () => {
    storage.set('dash:inspector-widths', JSON.stringify({ narrow: 26, expanded: 40 }));
    mount();
    openFile();
    await settle();
    // 40% plus the room the left sidebar freed (whole pixels).
    expect(px(inspector.pct)).toBeCloseTo(px(40 + pctOf(240) - pctOf(RAIL_PX)), -0.5);
  });

  it('a task picked before the task sidebar mounts lands once its handle is live, not on the stub', async () => {
    useProjects.setState({ activeTaskId: null });
    mount({ inspectorMounted: false });
    useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
    useProjects.setState({ activeTaskId: 't1' });
    expect(state().expanded).toBe(true);
    expect(state().motion).toBeNull();
    // The ref fires with the library's stub; its methods go live later in
    // the same commit.
    inspector.phase = 'stub';
    layout.refs.inspectorPanel(inspector.handle);
    inspector.phase = 'live';
    expect(state().motion).toBeNull();
    await Promise.resolve();
    // At once, no ease: the expanded width; the left sidebar is the app's,
    // and stays as it was.
    expect(state()).toMatchObject({ motion: null, motionPhase: null, taskSidebarAnimating: false });
    expect(inspector.pct).toBeGreaterThan(26);
    expect(left.collapsed).toBe(false);
  });

  it('a task that opens expanded lands though its panel is let go and handed over again as it mounts', async () => {
    useProjects.setState({ activeTaskId: null });
    mount({ inspectorMounted: false });
    useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
    useProjects.setState({ activeTaskId: 't1' });
    inspector = new FakePanel(26);
    // As React's strict mode does with a ref, the library's handle the same.
    layout.refs.inspectorPanel(inspector.handle);
    layout.refs.inspectorPanel(null);
    layout.refs.inspectorPanel(inspector.handle);
    await Promise.resolve();
    expect(inspector.pct).toBeGreaterThan(26);
    expect(state().landedListPct).not.toBeNull();
  });

  it('a task that opens expanded gives back the narrow width it had as its editor closes', async () => {
    // The person's own list column width beside an editor, kept from before.
    storage.set('dash:inspector-widths', JSON.stringify({ narrow: 26, list: 40 }));
    useProjects.setState({ activeTaskId: null });
    mount({ inspectorMounted: false });
    useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
    useProjects.setState({ activeTaskId: 't1' });
    inspector = new FakePanel(60);
    inspector.phase = 'stub';
    layout.refs.inspectorPanel(inspector.handle);
    inspector.phase = 'live';
    await Promise.resolve();
    await settle();
    // The split's list column: what the layout planned for it, else its own.
    const listShare = state().landedListPct ?? 40;
    listPx = (listShare / 100) * (px(inspector.pct) - 8);
    layout.actions.narrowEditor();
    await settle();
    expect(inspector.pct).toBeCloseTo(26, 1);
    expect(stored().narrow).toBe(26);
    expect(state().landedListPct).toBeNull();
  });

  it('a panel unmounted before its deferred plan runs is not planned', async () => {
    useProjects.setState({ activeTaskId: null });
    mount({ inspectorMounted: false });
    useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
    useProjects.setState({ activeTaskId: 't1' });
    layout.refs.inspectorPanel(inspector.handle);
    layout.refs.inspectorPanel(null);
    inspector.phase = 'dead';
    await Promise.resolve();
    expect(state().motion).toBeNull();
  });
});

describe('leaving the task', () => {
  it('to the project page from expanded: no plan runs on the unmounted panel', async () => {
    mount();
    openFile();
    await settle();
    useProjects.setState({ activeTaskId: null });
    // React unmounts the task sidebar with that render.
    layout.refs.inspectorPanel(null);
    inspector.phase = 'dead';
    expect(() => settle()).not.toThrow();
    expect(state()).toMatchObject({ motion: null, motionPhase: null, expanded: false });
  });

  it('a plan already running when the panel unmounts stops, and its move touches no dead handle', () => {
    mount();
    openFile();
    // Held, waiting for the editor; the task is closed meanwhile.
    useProjects.setState({ tasksByProject: { p1: [] }, activeTaskId: null });
    layout.refs.inspectorPanel(null);
    inspector.phase = 'dead';
    expect(() => settle()).not.toThrow();
    expect(state()).toMatchObject({ motion: null, taskSidebarAnimating: false });
  });

  /**
   * React renders the shell's other set of panels, the task sidebar mounted
   * (`next`) or not, and the library lays that set out as it last was
   * (`leftCollapsed`, `leftPx`): it keeps a layout per set, and reports the
   * one it restored. No panel's collapse or
   * expand reaction runs: the library reports a resize only from its
   * ResizeObserver, a frame later, by when the layout has put the left
   * sidebar back. Till that frame's render the left sidebar's element shows
   * the restored layout.
   */
  const changeSet = (next: FakePanel | null, leftCollapsed: boolean, leftPx = 240) => {
    if (next) {
      next.phase = 'stub';
      layout.refs.inspectorPanel(next.handle);
      next.phase = 'live';
      inspector = next;
    } else {
      layout.refs.inspectorPanel(null);
      inspector.phase = 'dead';
    }
    left.collapsed = leftCollapsed;
    left.pct = pctOf(leftPx);
    reportShell();
    const shown = left;
    shown.domPx = px(shown.getSize().asPercentage);
    setTimeout(() => (shown.domPx = undefined), 16);
  };

  it("keeps the app sidebar's width between the project page and its tasks, whatever their layouts hold", async () => {
    mount();
    dragLeft(300);
    useProjects.setState({ activeTaskId: null });
    changeSet(null, false, 220);
    await Promise.resolve();
    expect(px(left.pct)).toBeCloseTo(300, 1);
    dragLeft(270);
    useProjects.setState({ activeTaskId: 't1' });
    changeSet(new FakePanel(26), false, 320);
    await Promise.resolve();
    expect(px(left.pct)).toBeCloseTo(270, 1);
    // The centre pays for the difference.
    expect(inspector.pct).toBe(26);
  });

  it('an app sidebar hidden on the project page opens at its width on a task whose centre has no room, the task sidebar giving it', async () => {
    useProjects.setState({ activeTaskId: null });
    mount({ inspectorMounted: false });
    dragLeft(300);
    layout.actions.toggleSidebar();
    await settle();
    useProjects.setState({ activeTaskId: 't1' });
    changeSet(new FakePanel(pctOf(GROUP_PX - RAIL_PX - MAIN_MIN_PX)), false, 240);
    await Promise.resolve();
    expect(left.collapsed).toBe(true);
    layout.actions.toggleSidebar();
    await settle();
    expect(left.collapsed).toBe(false);
    expect(px(left.pct)).toBeCloseTo(300, 1);
    expect(px(inspector.pct)).toBeCloseTo(GROUP_PX - 300 - MAIN_MIN_PX, 1);
  });

  it('an app sidebar dragged onto its rail on a task opens on the project page at the width it had', async () => {
    mount();
    dragLeft(300);
    left.collapsed = true;
    reportShell();
    layout.actions.sidebarCollapsed();
    useProjects.setState({ activeTaskId: null });
    changeSet(null, false, 220);
    await Promise.resolve();
    expect(left.collapsed).toBe(true);
    layout.actions.toggleSidebar();
    await settle();
    expect(left.collapsed).toBe(false);
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });

  it('an app sidebar an expand lent stays on its rail on the project page and on the task opened from it, and comes back at its width', async () => {
    mount();
    dragLeft(300);
    openFile();
    await settle();
    expect(left.collapsed).toBe(true);
    useProjects.setState({ activeTaskId: null });
    changeSet(null, false, 220);
    await Promise.resolve();
    expect(left.collapsed).toBe(true);
    // The task opens narrow.
    useEditors.getState().hide(task.path);
    useProjects.setState({ activeTaskId: 't1' });
    changeSet(new FakePanel(26), false, 320);
    await Promise.resolve();
    expect(left.collapsed).toBe(true);
    // Still lent: expanding and narrowing there gives it back.
    openFile();
    await settle();
    layout.actions.narrowEditor();
    await settle();
    expect(left.collapsed).toBe(false);
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });

  it.each([
    ['before its ease', 0],
    ['mid-ease', 300],
  ])(
    'while its editor closes, %s: the lent app sidebar is back and the editor closed',
    async (_, ms) => {
      mount();
      openFile();
      await settle();
      expect(left.collapsed).toBe(true);
      layout.actions.closeEditor(task.path);
      await vi.advanceTimersByTimeAsync(ms);
      expect(state().motionPhase).toBe(ms === 0 ? 'held' : 'easing');
      useProjects.setState({ activeTaskId: null });
      changeSet(null, true);
      await settle();
      expect(left.collapsed).toBe(false);
      expect(useEditors.getState().byCwd[task.path]).toBeUndefined();
    },
  );

  it('while the app sidebar is toggled beside an open editor, before its ease: the toggle lands', async () => {
    mount();
    openFile();
    await settle();
    expect(left.collapsed).toBe(true);
    layout.actions.toggleSidebar();
    expect(state().motionPhase).toBe('held');
    useProjects.setState({ activeTaskId: null });
    changeSet(null, true);
    await settle();
    expect(left.collapsed).toBe(false);
  });

  it('keeps no note of the app sidebar for a set change taken back before a render', async () => {
    mount();
    dragLeft(300);
    useProjects.setState({ activeTaskId: null });
    useProjects.setState({ activeTaskId: 't1' });
    layout.actions.toggleSidebar();
    await settle();
    expect(left.collapsed).toBe(true);
    // The task sidebar mounted again with no set change (a remount).
    layout.refs.inspectorPanel(null);
    changeSet(new FakePanel(26), true, 300);
    await Promise.resolve();
    expect(left.collapsed).toBe(true);
    layout.actions.toggleSidebar();
    await settle();
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });

  it('an app sidebar the person opens on the project page stays open, at its width, on the task opened from it', async () => {
    mount();
    openFile();
    await settle();
    const { narrow } = stored();
    useProjects.setState({ activeTaskId: null });
    changeSet(null, true, 240);
    layout.actions.toggleSidebar();
    await settle();
    expect(left.collapsed).toBe(false);
    dragLeft(340);
    useProjects.setState({ activeTaskId: 't1' });
    // The task opens expanded, in the layout the library kept for it: the
    // sidebar lent, the centre at its least.
    changeSet(new FakePanel(pctOf(GROUP_PX - RAIL_PX - MAIN_MIN_PX)), true, 240);
    await Promise.resolve();
    expect(px(left.pct)).toBeCloseTo(340, 1);
    // The editor takes the room the open sidebar leaves: no more, or the
    // library folds the sidebar to make it.
    const landedPx = px(parseFloat(inspector.resizes.at(-1)!));
    expect(landedPx).toBeLessThanOrEqual(GROUP_PX - px(left.pct) - MAIN_MIN_PX - 8 + 0.5);
    expect(stored().narrow).toBe(narrow);
    // The panel's first resize since it mounted reports how it landed.
    layout.actions.inspectorExpanded({ mount: true });
    await settle();
    expect(px(inspector.pct)).toBeCloseTo(landedPx, 5);
    expect(left.collapsed).toBe(false);
    // The loan is over: narrowing leaves it as it is.
    layout.actions.narrowEditor();
    await settle();
    expect(left.collapsed).toBe(false);
  });

  it('a launch leaves the app sidebar as the restored task had it, not as the shell shown while its tasks load', async () => {
    stop();
    useProjects.setState({ tasksByProject: {}, activeTaskId: 't1' });
    layout = createLayout();
    stop = runInit(layout.module(deps()).init);
    // The shell without a task sidebar, its layout with the sidebar open.
    mount({ inspectorMounted: false });
    // The task's tasks arrive; its layout has the sidebar on its rail.
    useProjects.setState({ tasksByProject: { p1: [task] } });
    changeSet(new FakePanel(26), true, 240);
    await Promise.resolve();
    expect(left.collapsed).toBe(true);
  });

  it('a launch opens the app sidebar at its kept width, on the shell shown while the tasks load and on the task', async () => {
    stop();
    storage.set('dash:sidebar-width', String(pctOf(300)));
    useProjects.setState({ tasksByProject: {}, activeTaskId: 't1' });
    layout = createLayout();
    stop = runInit(layout.module(deps()).init);
    mount({ inspectorMounted: false });
    await Promise.resolve();
    expect(px(left.pct)).toBeCloseTo(300, 1);
    useProjects.setState({ tasksByProject: { p1: [task] } });
    changeSet(new FakePanel(26), false, 320);
    await Promise.resolve();
    expect(px(left.pct)).toBeCloseTo(300, 1);
  });
});

describe('a task switch', () => {
  const other = { id: 't2', projectId: 'p1', name: 't2', path: '/w/t2' } as Task;

  const landed = () =>
    expect(state()).toMatchObject({
      motion: null,
      motionPhase: null,
      taskSidebarAnimating: false,
      sidebarAnimating: false,
    });

  it('from an expanded task to a narrow one lands at the narrow width at once', async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount();
    openFile();
    await settle();
    // The outgoing task's list, as wide as review mode's clamp would make it.
    listPx = 500;
    useProjects.setState({ activeTaskId: 't2' });
    expect(state().expanded).toBe(false);
    landed();
    expect(inspector.pct).toBe(26);
    // The left sidebar is the app's: still lent, whichever task is open.
    expect(left.collapsed).toBe(true);
  });

  it("never moves the left sidebar; the user's own narrowing gives back what expanding lent", async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount();
    openFile();
    await settle();
    const expandedPct = inspector.pct;
    useProjects.setState({ activeTaskId: 't2' });
    useProjects.setState({ activeTaskId: 't1' });
    landed();
    expect(left.collapsed).toBe(true);
    // The lent room still counts: the same expanded width as before the switch.
    expect(inspector.pct).toBeCloseTo(expandedPct, 5);
    layout.actions.narrowEditor();
    await settle();
    expect(left.collapsed).toBe(false);
    expect(left.pct).toBeCloseTo(pctOf(240), 5);
  });

  it('to an expanded task lands at the expanded width at once, without waiting for the editor', () => {
    pendingLoad();
    useProjects.setState({ tasksByProject: { p1: [task, other] }, activeTaskId: 't2' });
    mount();
    useEditors.getState().open({ cwd: task.path, filePath: 'a.ts' });
    useProjects.setState({ activeTaskId: 't1' });
    landed();
    expect(inspector.pct).toBeGreaterThan(26);
    expect(left.collapsed).toBe(false);
  });

  it("mid-ease of the user's own expand lands the new task and leaves no flag to ease the next move", async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount();
    openFile();
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motionPhase).toBe('easing');
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(inspector.pct).toBe(26);
    // The user's expand landed, its lending with it.
    expect(left.collapsed).toBe(true);
    await settle();
    landed();
  });

  it("during the user's own close, to a task that is narrow too: the close lands at once, its editor closed", async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount();
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().motion).toMatchObject({ to: 'narrow' });
    await vi.advanceTimersByTimeAsync(300);
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(inspector.pct).toBeCloseTo(26, 5);
    expect(left.collapsed).toBe(false);
    expect(useEditors.getState().byCwd[task.path]).toBeUndefined();
  });

  it("during the held layout of the user's own expand, to a narrow task: the unmoved panel is not kept as the expanded width", async () => {
    pendingLoad();
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount();
    openFile();
    expect(state().motionPhase).toBe('held');
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(inspector.pct).toBeCloseTo(26, 5);
    expect(stored().expanded).toBeUndefined();
  });

  it("during the user's own close, to an expanded task: the closing editor is closed, not left hidden", async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    useEditors.getState().open({ cwd: other.path, filePath: 'b.ts' });
    mount();
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motion).toMatchObject({ to: 'narrow', phase: 'easing' });
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(state().expanded).toBe(true);
    expect(useEditors.getState().byCwd[task.path]).toBeUndefined();
    expect(useEditors.getState().byCwd[other.path]).toMatchObject({ hidden: false });
  });

  it("before the user's own close eases, to an expanded task: the app sidebar stays lent until that one's editor closes", async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    useEditors.getState().open({ cwd: other.path, filePath: 'b.ts' });
    mount();
    openFile();
    await settle();
    listPx = px(30);
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().motionPhase).toBe('held');
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(left.collapsed).toBe(true);
    // The narrow width stored, not a list measured in the outgoing task's split.
    expect((state().landedListPct! / 100) * (px(inspector.pct) - SIDEBAR_GUTTER_PX)).toBeCloseTo(
      px(26),
      5,
    );
    layout.actions.closeEditor(other.path);
    await settle();
    expect(left.collapsed).toBe(false);
  });

  it("during the rail's terminal show: the show lands, and focuses no terminal of the task left", async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount({ inspectorCollapsed: true });
    layout.refs.shellDrawerPanel.current = new FakePanel(40, true).handle;
    layout.actions.showInspectorNarrow({ terminal: true });
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(inspector.collapsed).toBe(false);
    await settle();
    expect(focusDrawer).not.toHaveBeenCalled();
    // Unswitched, the show focuses its terminal once it is over.
    layout.actions.toggleInspector();
    await settle();
    layout.actions.showInspectorNarrow({ terminal: true });
    await settle();
    expect(focusDrawer.mock.calls).toEqual([['t2']]);
  });

  it('A → B → C in quick succession lands each, ending where C is', async () => {
    const third = { id: 't3', projectId: 'p1', name: 't3', path: '/w/t3' } as Task;
    useProjects.setState({ tasksByProject: { p1: [task, other, third] } });
    useEditors.getState().open({ cwd: third.path, filePath: 'c.ts' });
    mount();
    openFile();
    await settle();
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(inspector.pct).toBeCloseTo(26, 5);
    useProjects.setState({ activeTaskId: 't3' });
    landed();
    expect(inspector.pct).toBeGreaterThan(26);
    expect(left.collapsed).toBe(true);
    await settle();
    landed();
  });

  it('to a task behind the rail leaves the left sidebar as it was', async () => {
    useProjects.setState({ tasksByProject: { p1: [task, other] } });
    mount();
    openFile();
    await settle();
    dragShut();
    await settle();
    useProjects.setState({ activeTaskId: 't2' });
    landed();
    expect(inspector.collapsed).toBe(true);
    expect(left.collapsed).toBe(true);
  });
});

describe('collapsed', () => {
  it('beside an open editor the toggle folds only the column, the editor staying', async () => {
    mount();
    openFile();
    await settle();
    layout.actions.toggleInspector();
    await settle();
    expect(inspector.collapsed).toBe(false);
    expect(state().expanded).toBe(true);
    expect(useListFold.getState().listFolded).toBe(true);
    layout.actions.toggleInspector();
    expect(useListFold.getState().listFolded).toBe(false);
  });

  it('closing the editor beside a folded column leaves the sidebar on its rail; showing opens it narrow', async () => {
    mount();
    openFile();
    await settle();
    layout.actions.toggleInspector();
    layout.actions.closeEditor(task.path);
    await settle();
    expect(inspector.collapsed).toBe(true);
    expect(state().expanded).toBe(false);
    expect(useListFold.getState().listFolded).toBe(false);
    expect(useEditors.getState().byCwd[task.path]).toBeUndefined();
    expect(left.collapsed).toBe(false);
    layout.actions.toggleInspector();
    await settle();
    expect(inspector.pct).toBeCloseTo(26, 5);
  });

  it('hiding holds the content at its width, then collapses to the rail; showing comes back at that width', async () => {
    mount();
    layout.actions.toggleInspector();
    expect(state().motion).toMatchObject({ to: 'hidden', width: Math.round(px(26)) });
    await settle();
    expect(inspector.collapsed).toBe(true);
    expect(stored().narrow).toBe(26);
    layout.actions.toggleInspector();
    expect(state().motion).toMatchObject({ to: 'shown', width: Math.round(px(26)) });
    await settle();
    expect(inspector.collapsed).toBe(false);
    expect(inspector.pct).toBe(26);
  });

  it('a click on the rail opens the panel at its last width', async () => {
    mount();
    inspector.pct = 31;
    layout.actions.toggleInspector();
    await settle();
    layout.actions.showInspectorNarrow({ terminal: false });
    await settle();
    expect(inspector.collapsed).toBe(false);
    expect(inspector.pct).toBeCloseTo(31, 5);
    // Dragged shut (the library collapses it, then says so), the click
    // brings back the same width.
    inspector.collapsed = true;
    layout.actions.inspectorCollapsed();
    layout.actions.showInspectorNarrow({ terminal: false });
    await settle();
    expect(inspector.collapsed).toBe(false);
    expect(inspector.pct).toBeCloseTo(31, 5);
  });

  it('going narrow behind the rail keeps it collapsed and runs no motion of its own', async () => {
    mount();
    openFile();
    await settle();
    dragShut();
    await settle();
    layout.actions.narrowEditor();
    // The left sidebar comes back on its own, through a motion with no hold.
    expect(state().motion).toBeNull();
    await settle();
    expect(inspector.collapsed).toBe(true);
    expect(left.collapsed).toBe(false);
  });

  it('expanding a collapsed sidebar shows it', async () => {
    mount({ inspectorCollapsed: true });
    openFile();
    await settle();
    expect(inspector.collapsed).toBe(false);
  });

  it("the rail's show from expanded goes narrow first, then shows at the narrow width with the left sidebar back", async () => {
    mount();
    openFile();
    await settle();
    dragShut();
    await settle();
    layout.actions.showInspectorNarrow({ terminal: false });
    expect(state().expanded).toBe(false);
    await settle();
    expect(inspector.collapsed).toBe(false);
    expect(inspector.pct).toBeCloseTo(26, 5);
    expect(left.collapsed).toBe(false);
  });

  it('an ask to show something shows a railed sidebar narrow, but never mid-motion', async () => {
    mount();
    layout.actions.toggleInspector();
    // Easing to the rail: collapsed already, the motion not over.
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motion).toMatchObject({ to: 'hidden', phase: 'easing' });
    expect(inspector.collapsed).toBe(true);
    layout.actions.showNarrowIfRailed();
    expect(state().motion).toMatchObject({ to: 'hidden' });
    await settle();
    expect(inspector.collapsed).toBe(true);
    layout.actions.showNarrowIfRailed();
    await settle();
    expect(inspector.collapsed).toBe(false);
  });

  it("the rail's terminal show opens the drawer before the ease", async () => {
    mount({ inspectorCollapsed: true });
    const drawer = new FakePanel(40, true);
    layout.refs.shellDrawerPanel.current = drawer.handle;
    layout.actions.showInspectorNarrow({ terminal: true });
    vi.advanceTimersByTime(260);
    expect(drawer.collapsed).toBe(false);
    await settle();
    expect(inspector.collapsed).toBe(false);
  });

  it('Escape closes the editor only while it shows expanded', () => {
    mount();
    expect(layout.actions.editorShown()).toBe(false);
    openFile();
    expect(layout.actions.editorShown()).toBe(true);
    inspector.collapsed = true;
    expect(layout.actions.editorShown()).toBe(false);
  });
});

describe('widths', () => {
  it('a width below the min is clamped: the hand-off keeps the task sidebar within its bounds', async () => {
    const lent = pctOf(240) - pctOf(RAIL_PX);
    mount();
    openFile();
    await settle();
    // The left sidebar comes back: the room it takes comes from the task sidebar.
    inspector.pct = 50;
    layout.actions.toggleSidebar();
    await settle();
    expect(parseFloat(inspector.resizes.at(-1)!)).toBeCloseTo(50 - lent, 5);
    // It goes: the room it frees goes to the task sidebar, within its widest.
    inspector.pct = INSPECTOR_MAX_PCT - 1;
    layout.actions.toggleSidebar();
    await settle();
    expect(parseFloat(inspector.resizes.at(-1)!)).toBe(INSPECTOR_MAX_PCT);
    // Back again from near its least: never under it.
    inspector.pct = INSPECTOR_MIN_PCT + 1;
    layout.actions.toggleSidebar();
    await settle();
    expect(parseFloat(inspector.resizes.at(-1)!)).toBe(INSPECTOR_MIN_PCT);
  });
});

describe('motion', () => {
  it('under reduced motion the ease takes no time', () => {
    reducedMotion = true;
    mount();
    layout.actions.toggleInspector();
    // Frames settle (the cap), then the ease is 0ms.
    vi.advanceTimersByTime(251);
    expect(state().motion).toBeNull();
    expect(inspector.collapsed).toBe(true);
  });

  it('a new motion supersedes one not yet moved: its move lands at once, then the new one eases', async () => {
    mount();
    // ⌘B, then ⌘⌥B before the first has eased.
    layout.actions.toggleSidebar();
    layout.actions.toggleInspector();
    expect(left.collapsed).toBe(true);
    expect(state().motion).toMatchObject({ to: 'hidden', phase: 'held' });
    expect(inspector.collapsed).toBe(false);
    await settle();
    expect(left.collapsed).toBe(true);
    expect(inspector.collapsed).toBe(true);
  });

  it('a motion already moved is not moved again when superseded', async () => {
    mount();
    layout.actions.toggleSidebar();
    await vi.advanceTimersByTimeAsync(300);
    expect(state().motionPhase).toBe('easing');
    expect(left.collapsed).toBe(true);
    layout.actions.toggleInspector();
    await settle();
    expect(left.collapsed).toBe(true);
    expect(inspector.collapsed).toBe(true);
  });
});

describe('a shown file', () => {
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const show = (taskId = task.id) =>
    useEditorTabs.getState().show(taskId, 'a.md', { lines: null, rendered: true });
  const shown = (taskId = task.id) => useEditorTabs.getState().shown[taskId];

  beforeEach(() => {
    useEditorTabs.setState({ shown: {} });
    useListFold.setState({ listFolded: false });
    useSettings.setState({ taskSidebarCollapsed: false });
  });

  it('opens its editor expanded, then folds the list beside it once on screen', async () => {
    mount();
    show();
    await flush();
    expect(state().expanded).toBe(true);
    expect(useListFold.getState().listFolded).toBe(true);
    expect(shown()?.onScreen).toBe(true);
  });

  it('behind a collapsed sidebar, it comes out of its rail first', async () => {
    mount({ inspectorCollapsed: true });
    useSettings.setState({ taskSidebarCollapsed: true });
    show();
    await flush();
    expect(state().expanded).toBe(true);
    await settle();
    expect(inspector.collapsed).toBe(false);
  });

  it("waits for its task: another task's show moves nothing", async () => {
    mount();
    show('t2');
    await flush();
    expect(state().expanded).toBe(false);
    expect(shown('t2')?.onScreen).toBe(false);
  });

  it('a show pending for another task comes on screen once that task is active', async () => {
    const t2 = { id: 't2', projectId: 'p1', name: 't2', path: '/w/t2' } as Task;
    useProjects.setState({ tasksByProject: { p1: [task, t2] } });
    mount();
    show('t2');
    await flush();
    useProjects.setState({ activeTaskId: 't2' });
    await flush();
    expect(state().expanded).toBe(true);
    expect(useEditors.getState().byCwd[t2.path]).toBeDefined();
    expect(useListFold.getState().listFolded).toBe(true);
    expect(shown('t2')?.onScreen).toBe(true);
  });
});

describe('teardown', () => {
  it("cancels a panel's pending animate clear", async () => {
    layout.useLayout.setState({ taskSidebarAnimating: true });
    layout.actions.inspectorCollapsed();
    stop();
    stop = () => {};
    await vi.advanceTimersByTimeAsync(5_000);
    expect(state().taskSidebarAnimating).toBe(true);
  });
});
