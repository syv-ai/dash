import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { runInit } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useEditors, useEditorTabs, useListFold } from '@renderer/features/editor';
import { useReviewModes } from '@renderer/features/review';
import { useSettings } from '@renderer/state/settings';
import { SIDEBAR_GUTTER_PX } from '@renderer/features/inspector';
import { RAIL_PX } from '@renderer/ui/components';
import { type PanelImperativeHandle } from '@renderer/ui/primitives';
import { createLayout, type Layout } from '../layoutStore';

/*
 * What the layout adds to the shell's model (`shellModel.test`, which has the
 * widths' rules): the planned motion's order, the editor's close, the
 * keyboard, a task switch landing at once, what is kept across runs, and a
 * shown file.
 */

vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const WINDOW_PX = 1278;
const px = (pct: number) => (pct / 100) * WINDOW_PX;
/** The task sidebar's default narrow width, and the app sidebar's here (its least). */
const NARROW = px(26);
const LEFT = 240;

const task = { id: 't1', projectId: 'p1', name: 't1', path: '/w/t1' } as Task;
const other = { id: 't2', projectId: 'p1', name: 't2', path: '/w/t2' } as Task;
let storage: Map<string, string>;
let reducedMotion = false;
let layout: Layout;
let stop: () => void;
let resizeListeners: Set<() => void>;
let loadEditor: () => Promise<unknown>;
const focusDrawer = vi.fn<(taskId: string) => void>();
const focusPane = vi.fn<(id: string) => void>();

const state = () => layout.useLayout.getState();
const shown = () => state().shown;
const stored = () => JSON.parse(storage.get('dash:inspector-widths') ?? '{}');
const openFile = (cwd = task.path) => useEditors.getState().open({ cwd, filePath: 'a.ts' });
const select = (id: string | null) => useProjects.setState({ activeTaskId: id });
const resizeWindow = (width: number) => {
  (window as { innerWidth: number }).innerWidth = width;
  for (const fn of resizeListeners) fn();
};
/** A sidebar dragged by its handle to `width`, let go there. */
const drag = (side: 'left' | 'inspector', width: number) => {
  layout.actions.resizeSidebar(side, width);
  layout.actions.resizeEnded();
};
/** Every timer and frame of a planned motion, to its end; into its ease. */
const settle = () => vi.advanceTimersByTimeAsync(2000);
const untilEasing = () => vi.advanceTimersByTimeAsync(300);
/** A chunk load that ends when the test says. */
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
/** A layout as the app starts one, on what is stored: no editor is open. */
const launch = () => {
  stop();
  useEditors.setState({ byCwd: {} });
  layout = createLayout();
  stop = runInit(
    layout.module({
      focusPane,
      healFocus: vi.fn(),
      focusDrawer,
      // Never opened since launch, it has no size to go back to: its default.
      expandShellDrawer: (d) => {
        d.expand();
        d.resize('40%');
      },
      loadEditor: () => loadEditor(),
      editorWidthPx: () => WINDOW_PX * 0.24 - SIDEBAR_GUTTER_PX,
    }).init,
  );
};
const landed = () =>
  expect(state()).toMatchObject({ motion: null, motionPhase: null, leftHold: null });

beforeEach(() => {
  vi.useFakeTimers();
  storage = new Map();
  reducedMotion = false;
  resizeListeners = new Set();
  focusDrawer.mockClear();
  focusPane.mockClear();
  loadEditor = () => Promise.resolve();
  vi.stubGlobal('window', {
    innerWidth: WINDOW_PX,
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
  useEditorTabs.setState({ shown: {} });
  useListFold.setState({ listFolded: false, listRailed: false });
  useSettings.setState({
    sidebarCollapsed: false,
    taskSidebarCollapsed: false,
    shellDrawerCollapsed: false,
  });
  useProjects.setState({
    tasksByProject: { p1: [task, other] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  stop = () => {};
  launch();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the planned motion', () => {
  it('opening a file: held first at the widths it leaves, the list as wide as the narrow column, then one ease', async () => {
    const chunk = pendingLoad();
    const before = shown();
    openFile();
    expect(state()).toMatchObject({ expanded: true, motionPhase: 'held', leftHold: null });
    const held = state().motion!;
    expect(held).toMatchObject({ to: 'expanded', phase: 'held' });
    expect((held.listPct! / 100) * (held.width - SIDEBAR_GUTTER_PX)).toBeCloseTo(NARROW, 0);
    // Nothing moves until the editor's chunk has loaded and frames settle.
    await vi.advanceTimersByTimeAsync(1000);
    expect(state().motionPhase).toBe('held');
    expect(shown()).toEqual(before);
    chunk.resolve();
    await untilEasing();
    expect(state()).toMatchObject({
      motionPhase: 'easing',
      motion: { ...held, phase: 'easing' },
      // The app sidebar crosses to its rail at its open width, fading.
      leftHold: { width: LEFT, fade: 'out' },
    });
    expect(shown().leftRailed).toBe(true);
    expect(shown().inspector).toBeCloseTo(held.width, 0);
    await settle();
    landed();
  });

  it('an editor chunk that fails to load eases anyway', async () => {
    const chunk = pendingLoad();
    openFile();
    chunk.reject();
    await untilEasing();
    expect(state().motionPhase).toBe('easing');
  });

  it('an expand taken back while its chunk loads moves nothing, then or when the chunk lands', async () => {
    const chunk = pendingLoad();
    const before = shown();
    openFile();
    layout.actions.narrowEditor();
    landed();
    chunk.resolve();
    await settle();
    expect(state().expanded).toBe(false);
    expect(shown()).toEqual(before);
  });

  it('going narrow holds the split at its width till the ease is over', async () => {
    openFile();
    await settle();
    const width = Math.round(shown().inspector!);
    layout.actions.narrowEditor();
    expect(state()).toMatchObject({
      expanded: false,
      motion: { to: 'narrow', phase: 'held', width },
    });
    await untilEasing();
    expect(state().motion).toMatchObject({ phase: 'easing', width });
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });

  it('hiding and showing hold the content at its open width', async () => {
    layout.actions.toggleInspector();
    expect(state().motion).toMatchObject({ to: 'hidden', width: Math.round(NARROW) });
    await settle();
    expect(shown()).toMatchObject({ inspectorRailed: true, inspector: RAIL_PX });
    layout.actions.toggleInspector();
    expect(state().motion).toMatchObject({ to: 'shown', width: Math.round(NARROW) });
    await settle();
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });

  it('behind the rail, going narrow holds nothing: only the app sidebar comes back', async () => {
    openFile();
    await settle();
    drag('inspector', 0);
    layout.actions.narrowEditor();
    expect(state()).toMatchObject({ motion: null, motionPhase: 'held' });
    await settle();
    expect(shown()).toMatchObject({ inspectorRailed: true, leftRailed: false });
  });

  it('a second one asked for before the first has moved eases both, from where they are', async () => {
    const before = shown();
    layout.actions.toggleSidebar();
    layout.actions.toggleInspector();
    expect(state().motion).toMatchObject({ to: 'hidden', phase: 'held' });
    expect(shown()).toEqual(before);
    await untilEasing();
    expect(state().leftHold).toEqual({ width: LEFT, fade: 'out' });
    await settle();
    expect(shown()).toMatchObject({ leftRailed: true, inspectorRailed: true });
  });

  it('under reduced motion the ease takes no time', () => {
    reducedMotion = true;
    layout.actions.toggleInspector();
    // Frames settle (the cap), then the ease is 0ms.
    vi.advanceTimersByTime(251);
    landed();
    expect(shown().inspectorRailed).toBe(true);
  });

  it.each([
    ['a window resized', () => resizeWindow(1200)],
    ['a handle dragged', () => layout.actions.resizeSidebar('left', 300)],
  ])('%s ends it at once', (_, move) => {
    layout.actions.toggleInspector();
    move();
    landed();
    expect(shown().inspectorRailed).toBe(true);
  });

  it('stops with the module', async () => {
    layout.actions.toggleInspector();
    stop();
    stop = () => {};
    landed();
    await settle();
    landed();
  });
});

describe('a handle', () => {
  it('moves its sidebar at once, and keeps the width only once it is let go', () => {
    layout.actions.resizeSidebar('inspector', 400);
    layout.actions.resizeSidebar('inspector', 420);
    expect(shown().inspector).toBeCloseTo(420, 5);
    landed();
    expect(stored().narrow).toBeUndefined();
    layout.actions.resizeEnded();
    expect(stored().narrow).toBeCloseTo((420 / WINDOW_PX) * 100, 5);
  });

  it('drawn over the other sidebar and back leaves that one as it was', () => {
    const before = shown();
    layout.actions.resizeSidebar('inspector', 0);
    expect(shown().inspectorRailed).toBe(true);
    layout.actions.resizeSidebar('inspector', before.inspector!);
    layout.actions.resizeEnded();
    expect(shown()).toEqual(before);
  });

  it('whose drag is taken away puts the sidebar back where it was grabbed', () => {
    const before = shown();
    layout.actions.resizeSidebar('left', 0);
    layout.actions.resizeCancelled();
    expect(shown()).toEqual(before);
    expect(useSettings.getState().sidebarCollapsed).toBe(false);
  });

  it('and does so though a view row was measured, the same, meanwhile', () => {
    layout.actions.setSidebarTabsPx(100);
    const before = shown();
    layout.actions.resizeSidebar('left', 300);
    layout.actions.setSidebarTabsPx(100);
    layout.actions.resizeCancelled();
    expect(shown()).toEqual(before);
  });

  it('dragged on after the window changed under it goes on from there', () => {
    layout.actions.resizeSidebar('left', 300);
    resizeWindow(1600);
    layout.actions.resizeSidebar('left', 320);
    layout.actions.resizeCancelled();
    expect(shown().left).toBeCloseTo((300 / WINDOW_PX) * 1600, 5);
  });

  it.each(['left', 'inspector'] as const)(
    'folds and opens the %s sidebar, and resets it',
    (side) => {
      const railed = () => (side === 'left' ? shown().leftRailed : shown().inspectorRailed);
      const before = shown()[side]!;
      drag(side, before + 40);
      layout.actions.foldSidebar(side, true);
      expect(railed()).toBe(true);
      layout.actions.foldSidebar(side, false);
      expect(shown()[side]).toBeCloseTo(before + 40, 5);
      layout.actions.resetSidebar(side);
      expect(shown()[side]).toBeCloseTo(before, 5);
    },
  );

  it("the list's: going narrow keeps the width it was dragged to, a share of the window", async () => {
    openFile();
    await settle();
    const splitPx = shown().inspector! - SIDEBAR_GUTTER_PX;
    layout.actions.releaseLandedList((px(30) / splitPx) * 100);
    layout.actions.narrowEditor();
    await settle();
    expect(shown().inspector).toBeCloseTo(px(30), 5);
    // Said once: the next close keeps what the narrow column is dragged to.
    drag('inspector', px(35));
    openFile();
    await settle();
    layout.actions.narrowEditor();
    await settle();
    expect(shown().inspector).toBeCloseTo(px(35), 5);
  });

  it("the list's, dragged in one task, is not the next one's to keep", async () => {
    openFile(other.path);
    openFile();
    await settle();
    layout.actions.releaseLandedList(45);
    select('t2');
    layout.actions.narrowEditor();
    await settle();
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });
});

describe('closing the editor', () => {
  const editor = (cwd = task.path) => useEditors.getState().byCwd[cwd];

  it('goes narrow first, and closes it once eased', async () => {
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({ motionPhase: 'held', motion: { to: 'narrow' } });
    expect(editor()).toMatchObject({ hidden: true });
    await settle();
    expect(editor()).toBeUndefined();
  });

  it.each([
    ['before it eases', ['held']],
    ['while it eases', ['easing']],
    ['before it eases, then while the next one does', ['held', 'easing']],
    ['while it eases, then before the next one does', ['easing', 'held']],
  ] as const)('a file opened again %s keeps the editor, and every width', async (_, phases) => {
    openFile();
    await settle();
    const open = shown();
    for (const phase of phases) {
      layout.actions.closeEditor(task.path);
      await (phase === 'held' ? vi.advanceTimersByTimeAsync(0) : untilEasing());
      expect(state().motionPhase).toBe(phase);
      openFile();
      await settle();
      expect(shown()).toEqual(open);
      expect(editor()).toMatchObject({ hidden: false });
    }
    layout.actions.closeEditor(task.path);
    await settle();
    expect(shown()).toMatchObject({ leftRailed: false, left: LEFT });
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });

  it('while its expand still eases goes back to the width the narrow column had', async () => {
    openFile();
    await untilEasing();
    expect(state().motionPhase).toBe('easing');
    layout.actions.closeEditor(task.path);
    await settle();
    expect(shown()).toMatchObject({ leftRailed: false, left: LEFT });
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });

  it('beside a folded column leaves the sidebar on its rail, the column open for the next', async () => {
    openFile();
    await settle();
    layout.actions.toggleInspector();
    expect(useListFold.getState().listFolded).toBe(true);
    layout.actions.closeEditor(task.path);
    await settle();
    expect(shown()).toMatchObject({ inspectorRailed: true, leftRailed: false });
    expect(useListFold.getState().listFolded).toBe(false);
    expect(editor()).toBeUndefined();
  });

  it('beside a column the split squeezed goes narrow', async () => {
    openFile();
    await settle();
    useListFold.getState().setListRailed(true);
    layout.actions.closeEditor(task.path);
    await settle();
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });

  it('behind the rail closes at once', async () => {
    openFile();
    await settle();
    drag('inspector', 0);
    expect(layout.actions.editorShown()).toBe(false);
    layout.actions.closeEditor(task.path);
    await vi.advanceTimersByTimeAsync(0);
    expect(editor()).toBeUndefined();
  });

  it.each(['t2', null])('a switch to %s meanwhile closes it', async (to) => {
    openFile();
    await settle();
    layout.actions.closeEditor(task.path);
    await untilEasing();
    select(to);
    landed();
    expect(editor()).toBeUndefined();
  });
});

describe("⌘B while the app sidebar's return, as the editor goes narrow,", () => {
  const goNarrow = () => layout.actions.narrowEditor();
  const returning = async (narrow: () => void, phase: 'held' | 'easing') => {
    openFile();
    await settle();
    narrow();
    if (phase === 'easing') await untilEasing();
    expect(state().motionPhase).toBe(phase);
  };
  const railClick = () => {
    drag('inspector', 0);
    layout.actions.showInspectorNarrow({ terminal: false });
  };

  const returns = [
    ['is held', goNarrow, 'held'],
    ['eases', goNarrow, 'easing'],
    ["is held, from the rail's click,", railClick, 'held'],
    ["eases, from the rail's click,", railClick, 'easing'],
  ] as const;
  it.each(
    returns.flatMap(([name, narrow, phase]) =>
      [1, 2].map((presses) => [name, presses, narrow, phase] as const),
    ),
  )('%s leaves it open, pressed %i times', async (_, presses, narrow, phase) => {
    await returning(narrow, phase);
    for (let i = 0; i < presses; i++) layout.actions.toggleSidebar();
    await settle();
    expect(shown()).toMatchObject({ leftRailed: false, left: LEFT });
    expect(useSettings.getState().sidebarCollapsed).toBe(false);
    // Once it is back, the key folds it.
    layout.actions.toggleSidebar();
    await settle();
    expect(shown().leftRailed).toBe(true);
  });

  it('was taken back by a file opened again opens it beside the editor, and folds it again', async () => {
    await returning(goNarrow, 'held');
    openFile();
    layout.actions.toggleSidebar();
    expect(state().expanded).toBe(true);
    await settle();
    expect(shown().leftRailed).toBe(false);
    layout.actions.narrowEditor();
    layout.actions.toggleSidebar();
    await settle();
    expect(shown().leftRailed).toBe(true);
  });
});

it('⌘B twice before the app sidebar has moved leaves it on its rail', async () => {
  drag('left', 0);
  layout.actions.toggleSidebar();
  layout.actions.toggleSidebar();
  await settle();
  expect(shown().leftRailed).toBe(true);
});

describe('a task switch', () => {
  it('lands at once, a new task or none, whatever was easing', async () => {
    openFile();
    await untilEasing();
    expect(state().motionPhase).toBe('easing');
    select('t2');
    landed();
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
    // The app sidebar is the app's: lent, whichever task is open.
    expect(shown().leftRailed).toBe(true);
    select(null);
    landed();
    expect(shown().inspector).toBeNull();
    await settle();
    landed();
  });

  it('to an expanded task waits for no editor, and plans its list as wide as the narrow column', () => {
    pendingLoad();
    select('t2');
    openFile();
    select('t1');
    landed();
    expect(state().expanded).toBe(true);
    const split = shown().inspector! - SIDEBAR_GUTTER_PX;
    expect((state().landedListPct! / 100) * split).toBeCloseTo(NARROW, 5);
    layout.actions.releaseLandedList();
    expect(state().landedListPct).toBeNull();
  });

  it('from a list folded beside its editor to a narrow task rests the sidebar on its rail, the fold over', async () => {
    openFile();
    await settle();
    layout.actions.toggleInspector();
    select('t2');
    expect(shown().inspectorRailed).toBe(true);
    expect(useListFold.getState().listFolded).toBe(false);
    select('t1');
    expect(shown().inspectorRailed).toBe(false);
  });

  it("before the person's own expand has moved keeps the loan it asked for", () => {
    pendingLoad();
    openFile();
    select('t2');
    landed();
    expect(shown().leftRailed).toBe(true);
    expect(stored()).toEqual({});
  });
});

describe('the rail', () => {
  it('shows the sidebar narrow from expanded, the app sidebar back in the same ease', async () => {
    openFile();
    await settle();
    drag('inspector', 0);
    layout.actions.showInspectorNarrow({ terminal: false });
    expect(state()).toMatchObject({ expanded: false, motion: { to: 'shown', phase: 'held' } });
    expect(shown().leftRailed).toBe(true);
    await untilEasing();
    expect(state().leftHold).toMatchObject({ fade: 'in' });
    expect(shown().inspector).toBeCloseTo(NARROW, 5);
  });

  it('an ask to show something shows it narrow, but never mid-motion', async () => {
    layout.actions.toggleInspector();
    await untilEasing();
    layout.actions.showNarrowIfRailed();
    expect(state().motion).toMatchObject({ to: 'hidden' });
    await settle();
    layout.actions.showNarrowIfRailed();
    expect(state().motion).toMatchObject({ to: 'shown' });
  });

  it('the toggle folds only the column beside an open editor, and unfolds one the split squeezed', async () => {
    openFile();
    await settle();
    const before = shown();
    layout.actions.toggleInspector();
    expect(useListFold.getState().listFolded).toBe(true);
    layout.actions.toggleInspector();
    expect(useListFold.getState().listFolded).toBe(false);
    useListFold.getState().setListRailed(true);
    layout.actions.toggleInspector();
    expect(useListFold.getState()).toMatchObject({ listFolded: false, listRailed: false });
    expect(shown()).toEqual(before);
  });

  it('hiding the sidebar with the keyboard in it hands it to the agent', async () => {
    layout.refs.inspectorBody.current = { contains: () => true } as unknown as HTMLDivElement;
    layout.actions.toggleInspector();
    await vi.advanceTimersByTimeAsync(20);
    expect(focusPane.mock.calls).toEqual([['agent']]);
  });
});

/** The task's terminal drawer, shut; opened by itself, it is at its least. */
const fakeDrawer = ({ saysShut = true } = {}) => {
  const drawer = {
    shut: true,
    pct: 0,
    handle: {
      isCollapsed: () => drawer.shut && saysShut,
      expand: () => Object.assign(drawer, { shut: false, pct: 10 }),
      collapse: () => Object.assign(drawer, { shut: true, pct: 0 }),
      resize: (size: string) => Object.assign(drawer, { pct: parseFloat(size) }),
    } as unknown as PanelImperativeHandle,
  };
  layout.refs.shellDrawerPanel.current = drawer.handle;
  return drawer;
};

it('the drawer toggle opens the drawer at its size, not the least it can have, and shuts it', () => {
  const drawer = fakeDrawer();
  layout.actions.toggleShellDrawer();
  expect(drawer).toMatchObject({ shut: false, pct: 40 });
  layout.actions.toggleShellDrawer();
  expect(drawer.shut).toBe(true);
});

describe("the rail's terminal", () => {
  let drawer: ReturnType<typeof fakeDrawer>;
  beforeEach(async () => {
    drawer = fakeDrawer();
    layout.actions.toggleInspector();
    await settle();
  });

  it('opens the drawer in the held layout, and takes the keyboard after the ease', async () => {
    layout.actions.showInspectorNarrow({ terminal: true });
    expect(state().motionPhase).toBe('held');
    expect(drawer.shut).toBe(false);
    expect(focusDrawer).not.toHaveBeenCalled();
    await settle();
    expect(focusDrawer.mock.calls).toEqual([['t1']]);
  });

  it('opens a drawer the library has not laid out, and so calls open', () => {
    useSettings.setState({ shellDrawerCollapsed: true });
    drawer = fakeDrawer({ saysShut: false });
    layout.actions.showInspectorNarrow({ terminal: true });
    expect(drawer.shut).toBe(false);
  });

  it('displaced by a file opened and closed, still has its drawer', async () => {
    layout.actions.showInspectorNarrow({ terminal: true });
    openFile();
    await vi.advanceTimersByTimeAsync(0);
    layout.actions.narrowEditor();
    await settle();
    expect(shown().inspectorRailed).toBe(false);
    expect(drawer.shut).toBe(false);
  });

  it('asked for while a hide is held opens the drawer, and takes the keyboard', async () => {
    layout.actions.toggleInspector();
    await settle();
    layout.actions.toggleInspector();
    expect(state().motionPhase).toBe('held');
    layout.actions.showShellDrawer();
    expect(drawer.shut).toBe(false);
    expect(focusDrawer.mock.calls).toEqual([['t1']]);
    await settle();
    expect(shown().inspectorRailed).toBe(false);
  });

  it('hands the keyboard to no drawer that stayed shut', async () => {
    layout.refs.shellDrawerPanel.current = {
      isCollapsed: () => true,
      expand: () => {},
      resize: () => {},
    } as unknown as PanelImperativeHandle;
    layout.actions.showInspectorNarrow({ terminal: true });
    await settle();
    expect(focusDrawer).not.toHaveBeenCalled();
  });

  it.each([
    ['a switch', () => select('t2'), false],
    ['a hide', () => layout.actions.toggleInspector(), true],
  ])('takes no keyboard after %s', async (_, leave, railed) => {
    layout.actions.showInspectorNarrow({ terminal: true });
    leave();
    await settle();
    expect(shown().inspectorRailed).toBe(railed);
    expect(focusDrawer).not.toHaveBeenCalled();
  });
});

describe('across runs', () => {
  it('a quit while narrow comes back wide with both sidebars, at the widths the person set', () => {
    drag('left', 300);
    drag('inspector', 400);
    const before = shown();
    resizeWindow(700);
    expect(shown()).toMatchObject({ leftRailed: true });
    launch();
    resizeWindow(WINDOW_PX);
    expect(shown().left).toBeCloseTo(before.left, 5);
    expect(shown().inspector).toBeCloseTo(before.inspector!, 5);
  });

  it('a sidebar the person put on its rail stays there', () => {
    layout.actions.toggleInspector();
    launch();
    expect(shown().inspectorRailed).toBe(true);
  });

  it('a quit while the app sidebar is lent comes back with it open, as asked', async () => {
    openFile();
    await settle();
    expect(shown().leftRailed).toBe(true);
    launch();
    expect(shown()).toMatchObject({ leftRailed: false, left: LEFT });
    // Closed now, on a narrow task: its room is the centre's, in the next run too.
    layout.actions.toggleSidebar();
    await settle();
    openFile();
    await settle();
    const before = shown();
    launch();
    openFile();
    await settle();
    expect(shown()).toEqual(before);
  });

  it('a quit after the app sidebar is closed beside an editor leaves the next one its room', async () => {
    openFile();
    await settle();
    layout.actions.toggleSidebar();
    await settle();
    layout.actions.toggleSidebar();
    await settle();
    const before = shown();
    launch();
    expect(shown().leftRailed).toBe(true);
    openFile();
    await settle();
    expect(shown()).toEqual(before);
    layout.actions.narrowEditor();
    await settle();
    expect(shown().leftRailed).toBe(true);
  });

  it('an unreadable note of whose room it is reads as none', () => {
    storage.set('dash:editor-has-room', '{');
    launch();
    expect(shown().leftRailed).toBe(false);
  });

  it('the expanded width is the one kept, plus the room the lent app sidebar adds', async () => {
    storage.set('dash:inspector-widths', JSON.stringify({ narrow: 26, expanded: 40, list: 35 }));
    launch();
    openFile();
    await settle();
    expect(shown().inspector).toBeCloseTo(px(40) + LEFT - RAIL_PX, 5);
    // A width put back to its default leaves the others kept.
    layout.actions.resetSidebar('inspector');
    expect(stored()).toEqual({ narrow: 26, list: 35 });
  });

  it("an earlier build's narrow window gives back the sidebars it took", () => {
    useSettings.setState({ sidebarCollapsed: true, taskSidebarCollapsed: true });
    storage.set('dash:shell-taken', JSON.stringify({ left: true, inspector: false }));
    launch();
    expect(shown()).toMatchObject({ leftRailed: false, inspectorRailed: true });
    expect(storage.has('dash:shell-taken')).toBe(false);
  });

  describe('from a build that left widths to the panel library', () => {
    const upgrade = (layoutThen: Record<string, number>) => {
      // No run of this build has been.
      storage.clear();
      storage.set('react-resizable-panels:shell:sidebar:main:changes', JSON.stringify(layoutThen));
    };

    it.each([
      ['open', 25, 25],
      ['on its rail', 4, 18],
    ])('its app sidebar, kept %s, is taken over', (_, was, pct) => {
      upgrade({ sidebar: was, main: 70, changes: 5 });
      launch();
      resizeWindow(2000);
      expect(shown().left).toBeCloseTo((pct / 100) * 2000, 5);
    });

    it('its dragged task sidebar is taken over, once, for the older width kept', () => {
      upgrade({ sidebar: 20, main: 45, changes: 35 });
      storage.set('dash:inspector-widths', JSON.stringify({ narrow: 30, list: 40 }));
      launch();
      expect(shown().inspector).toBeCloseTo(px(35), 5);
      expect(stored()).toEqual({ narrow: 35, list: 40 });
      drag('inspector', 400);
      launch();
      expect(shown().inspector).toBeCloseTo(400, 5);
    });

    it.each([
      [262, 1920],
      [330, 2560],
    ])('its task sidebar dragged to %i px in a window of %i is taken over', (width, windowPx) => {
      resizeWindow(windowPx);
      const changes = (width / windowPx) * 100;
      upgrade({ sidebar: 20, main: 80 - changes, changes });
      launch();
      layout.actions.setInspectorTabsPx(180);
      expect(shown().inspector).toBeCloseTo(width, 5);
    });

    it.each([
      ['on its rail', 5, true],
      // The window took it, so it shows again as it widens.
      ['on its rail in a window of 392 px', (RAIL_PX / 392) * 100, true],
      ['as wide as beside an editor', 60, false],
    ])('its task sidebar %s leaves the width kept', (_, changes, collapsed) => {
      upgrade({ sidebar: 20, main: 80 - changes, changes });
      useSettings.setState({ taskSidebarCollapsed: collapsed });
      storage.set('dash:shell-taken', JSON.stringify({ inspector: collapsed }));
      storage.set('dash:inspector-widths', JSON.stringify({ narrow: 30 }));
      launch();
      expect(shown().inspector).toBeCloseTo(px(30), 5);
    });
  });
});

describe('the task sidebar at its least', () => {
  /** Normal mode's five tabs as icons. */
  const ICONS_PX = 180;
  const review = (on: boolean) =>
    useReviewModes.setState({ modes: { t1: on ? { provider: 'github', number: 4 } : null } });
  beforeEach(() => layout.actions.setInspectorTabsPx(ICONS_PX));
  afterEach(() => useReviewModes.setState({ modes: {} }));

  it('goes down to 240 px', () => {
    drag('inspector', 242);
    expect(shown().inspector).toBeCloseTo(242, 5);
    drag('inspector', 200);
    expect(shown().inspector).toBeCloseTo(240, 5);
  });

  it('is 320 px in review mode, the width asked for back as it ends', () => {
    drag('inspector', 250);
    review(true);
    expect(shown().inspector).toBeCloseTo(320, 5);
    review(false);
    expect(shown().inspector).toBeCloseTo(250, 5);
  });

  it("is each task's own, by its mode", () => {
    drag('inspector', 250);
    review(true);
    select('t2');
    expect(shown().inspector).toBeCloseTo(250, 5);
    select('t1');
    expect(shown().inspector).toBeCloseTo(320, 5);
  });
});

describe('a shown file', () => {
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const show = (taskId = task.id) =>
    useEditorTabs.getState().show(taskId, 'a.md', { lines: null, rendered: true });
  const onScreen = (taskId = task.id) => useEditorTabs.getState().shown[taskId]?.onScreen;

  it('opens its editor expanded, then folds the list beside it once on screen', async () => {
    show();
    await flush();
    expect(state().expanded).toBe(true);
    expect(useListFold.getState().listFolded).toBe(true);
    expect(onScreen()).toBe(true);
  });

  it('behind a collapsed sidebar, it comes out of its rail first', async () => {
    layout.actions.toggleInspector();
    await settle();
    show();
    await flush();
    expect(state().expanded).toBe(true);
    await settle();
    expect(shown().inspectorRailed).toBe(false);
    expect(onScreen()).toBe(true);
  });

  it('behind a rail its expanded editor was dragged onto, too', async () => {
    openFile();
    await settle();
    drag('inspector', 0);
    show();
    await flush();
    await settle();
    expect(shown()).toMatchObject({ inspectorRailed: false });
    expect(state().expanded).toBe(true);
    expect(onScreen()).toBe(true);
  });

  it('for another task moves nothing until that task is active', async () => {
    show('t2');
    await flush();
    expect(state().expanded).toBe(false);
    expect(onScreen('t2')).toBe(false);
    select('t2');
    await flush();
    expect(state().expanded).toBe(true);
    expect(onScreen('t2')).toBe(true);
  });
});
