import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldFrame } from '@renderer/ui/components';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import { tags } from '@renderer/ui/__tests__/helpers/markup';
import { useListFold } from '../listFoldStore';
import { createTreePanel } from '../treePanel';

/*
 * The file tree column's panel against a fake handle: the remembered fold
 * eases it while followed, and its crossing holds its content.
 */

const RAIL = 40;
const MOUNTED = { mount: true };
const MOVED = { mount: false };

/** How the column opens, as its host says: at 36 % until it folds from
 *  another width, in a split with room for it. */
let openPct = 36;
let fits = true;
/** The person holds the divider. */
let pressed = false;
function treePanel(folded: boolean) {
  const panelRef: { current: PanelImperativeHandle | null } = { current: null };
  const tree = createTreePanel(
    {
      panelRef,
      collapsedSize: RAIL,
      opening: () => ({ pct: openPct, fits }),
      onFold: (fromPct) => void (openPct = fromPct),
      pressed: () => pressed,
    },
    folded,
  );
  return { ...tree, panelRef };
}

function fakePanel(collapsed = false) {
  const panel = {
    collapsed,
    isCollapsed: () => panel.collapsed,
    collapse: vi.fn(() => void (panel.collapsed = true)),
    // The library's own opens at its least where it knows no earlier width.
    expand: vi.fn(() => void ((panel.collapsed = false), (panel.pct = 15))),
    resize: vi.fn(
      (size: string) => void ((panel.collapsed = false), (panel.pct = parseFloat(size))),
    ),
    pct: 30,
    getSize: () => ({
      asPercentage: panel.collapsed ? 4 : panel.pct,
      inPixels: panel.collapsed ? 40 : 300,
    }),
  };
  return panel;
}

beforeEach(() => {
  openPct = 36;
  fits = true;
  pressed = false;
  vi.useFakeTimers();
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), localStorage: undefined });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  useListFold.setState({ listFolded: false, listRailed: false });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('tree panel', () => {
  it('the flag eases the panel there while followed, animating for the ease', () => {
    const tree = treePanel(false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    useListFold.getState().setListFolded(true);
    expect(tree.shown.get().animate).toBe(true);
    vi.advanceTimersByTime(16);
    expect(panel.collapse).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(tree.shown.get().animate).toBe(false);
    stop();
  });

  it('stopped, the flag moves nothing and no timer is left', () => {
    const tree = treePanel(false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    useListFold.getState().setListFolded(true);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(1000);
    expect(panel.collapse).not.toHaveBeenCalled();
    expect(panel.resize).not.toHaveBeenCalled();
  });

  it('a crossing with no ease (a drag) holds nothing', () => {
    const tree = treePanel(false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    tree.resized({ inPixels: 300, asPercentage: 30 });
    // The mount's own crossing holds nothing.
    tree.cross(false, MOUNTED);
    expect(tree.shown.get().held).toBeNull();
    // A drag shuts it: the library collapses it, the flag never eased it.
    panel.collapsed = true;
    tree.cross(true, MOVED);
    expect(tree.shown.get()).toMatchObject({ folded: true, held: null });
    panel.collapsed = false;
    tree.cross(false, MOVED);
    expect(tree.shown.get()).toMatchObject({ folded: false, held: null });
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('toggling crosses the rail with the held frame', () => {
    const tree = treePanel(false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    tree.resized({ inPixels: 300, asPercentage: 30 });
    tree.cross(false, MOVED);
    // The toggle folds it; the panel says so as it reaches the rail.
    useListFold.getState().setListFolded(true);
    vi.advanceTimersByTime(16);
    tree.cross(true, MOVED);
    const { held, folded } = tree.shown.get();
    expect(held).toEqual({ width: 300, fade: 'out' });
    // The frame's body, inside its clip.
    const body = (h: typeof held) =>
      tags(createElement(HeldFrame, { held: h, children: 'files' }))[1]!;
    expect(body(held).attrs.style).toContain('--held-width:300px');
    vi.advanceTimersByTime(1000);
    expect(tree.shown.get()).toMatchObject({ held: null, folded });
    expect(body(tree.shown.get().held).attrs.style).toBeUndefined();
    stop();
  });

  it('a panel that mounts after the flag moved lands as the flag asks, with no ease', () => {
    const tree = treePanel(false);
    const stop = tree.follow();
    // The flag folds while the split has still to commit: no handle yet.
    useListFold.getState().setListFolded(true);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    tree.resized({ inPixels: 300, asPercentage: 30 });
    expect(panel.collapse).toHaveBeenCalledOnce();
    expect(tree.shown.get().animate).toBe(false);
    // Only its first size lines it up.
    tree.resized({ inPixels: 40, asPercentage: 4 });
    vi.advanceTimersByTime(1000);
    expect(panel.collapse).toHaveBeenCalledOnce();
    stop();
  });

  it('the flag back before the ease begins leaves it not easing', () => {
    const tree = treePanel(false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    useListFold.getState().setListFolded(true);
    useListFold.getState().setListFolded(false);
    expect(tree.shown.get().animate).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(panel.collapse).not.toHaveBeenCalled();
    stop();
  });

  it('a crossing renders once, and a change of nothing not at all', () => {
    const tree = treePanel(false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    tree.resized({ inPixels: 300, asPercentage: 30 });
    tree.cross(false, MOVED);
    const renders = vi.fn();
    const off = tree.shown.subscribe(renders);
    tree.cross(false, MOVED);
    expect(renders).not.toHaveBeenCalled();
    panel.collapsed = true;
    tree.cross(true, MOVED);
    expect(renders).toHaveBeenCalledOnce();
    off();
    stop();
  });
});

/*
 * Whose fold it is: the panel's reports as the split hands them over (its size,
 * then the crossing, then the settled layout), and what is remembered after.
 */
describe('the remembered fold', () => {
  const DRAGGED = { isUserInteraction: true };
  const FITTED = { isUserInteraction: false };
  const fold = () => {
    const { listFolded, listRailed } = useListFold.getState();
    return { listFolded, listRailed };
  };

  /** A split with its list column mounted, `collapsed` or open. */
  function mounted(collapsed = false) {
    const tree = treePanel(useListFold.getState().listFolded);
    const stop = tree.follow();
    let panel = fakePanel(collapsed);
    const report = (mount: boolean) => {
      tree.resized(panel.getSize());
      tree.cross(panel.collapsed, { mount });
    };
    const mount = (landed: boolean) => {
      panel = fakePanel(landed);
      tree.panelRef.current = panel as unknown as PanelImperativeHandle;
      tree.settled(FITTED);
      report(true);
    };
    mount(collapsed);
    return {
      stop,
      mount,
      report: () => report(false),
      settled: tree.settled,
      panel: () => panel,
      /** The split's width moved the column over its rail. */
      squeeze(to: boolean) {
        panel.collapsed = to;
        tree.settled(FITTED);
        report(false);
      },
    };
  }

  it('a squeeze puts the column on its rail and remembers no fold', () => {
    const split = mounted();
    split.squeeze(true);
    expect(fold()).toEqual({ listFolded: false, listRailed: true });
    split.squeeze(false);
    expect(fold()).toEqual({ listFolded: false, listRailed: false });
    split.stop();
  });

  it('a column squeezed as the editor closed folds when the next one asks', () => {
    const split = mounted();
    split.squeeze(true);
    // The next editor's split lands open; a shown file folds its column.
    useListFold.getState().setListFolded(true);
    split.mount(false);
    vi.advanceTimersByTime(16);
    split.report();
    vi.advanceTimersByTime(1000);
    expect(split.panel().collapsed).toBe(true);
    expect(fold()).toEqual({ listFolded: true, listRailed: true });
    split.stop();
  });

  it('a squeezed column still opens from its rail', () => {
    const split = mounted();
    split.squeeze(true);
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(16);
    expect(split.panel().collapsed).toBe(false);
    split.stop();
  });

  it('a column the split opens before the ease begins keeps the width it opened at', () => {
    const split = mounted();
    split.squeeze(true);
    openPct = 50;
    useListFold.getState().setListFolded(false);
    split.squeeze(false);
    vi.advanceTimersByTime(1000);
    expect(split.panel()).toMatchObject({ collapsed: false, pct: 30 });
    expect(fold()).toEqual({ listFolded: false, listRailed: false });
    split.stop();
  });

  it('a column squeezed before its fold begins opens again at its width, not the rail’s', () => {
    const split = mounted();
    useListFold.getState().setListFolded(true);
    split.squeeze(true);
    vi.advanceTimersByTime(1000);
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(1000);
    expect(split.panel()).toMatchObject({ collapsed: false, pct: 36 });
    split.stop();
  });

  it('a column with no room to open stays on its rail, and says so', () => {
    const split = mounted();
    split.squeeze(true);
    split.panel().resize.mockImplementation(() => {});
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(1000);
    expect(fold()).toEqual({ listFolded: false, listRailed: true });
    split.stop();
  });

  it('a drag over the rail is remembered as it ends, either way', () => {
    const split = mounted();
    for (const to of [true, false]) {
      split.panel().collapsed = to;
      split.report();
      // Still held: the rail shows, nothing is decided.
      expect(fold()).toEqual({ listFolded: !to, listRailed: to });
      split.settled(DRAGGED);
      expect(fold()).toEqual({ listFolded: to, listRailed: to });
    }
    split.stop();
  });

  it('hiding the column and showing it again at once ends open', () => {
    const split = mounted();
    useListFold.getState().setListFolded(true);
    vi.advanceTimersByTime(16);
    // Shown again before the panel has reported the fold.
    useListFold.getState().setListFolded(false);
    split.report();
    vi.advanceTimersByTime(1000);
    expect(split.panel().collapsed).toBe(false);
    expect(fold()).toEqual({ listFolded: false, listRailed: false });
    split.stop();
  });

  it('a fold asked of a squeezed column holds as the split widens', async () => {
    const split = mounted();
    split.squeeze(true);
    useListFold.getState().setListFolded(true);
    split.squeeze(false);
    await Promise.resolve();
    expect(split.panel().collapsed).toBe(true);
    expect(fold()).toEqual({ listFolded: true, listRailed: true });
    split.stop();
  });

  it('a column the split opened under its fold opens again at the width it folded from', async () => {
    const split = mounted();
    split.panel().pct = 42;
    useListFold.getState().setListFolded(true);
    vi.advanceTimersByTime(1000);
    split.report();
    split.panel().pct = 15;
    split.squeeze(false);
    await Promise.resolve();
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(1000);
    expect(split.panel()).toMatchObject({ collapsed: false, pct: 42 });
    split.stop();
  });

  it('a drag holding the column open is not folded under the pointer', async () => {
    const split = mounted();
    await Promise.resolve();
    useListFold.getState().setListFolded(true);
    vi.advanceTimersByTime(1000);
    split.panel().collapsed = false;
    split.report();
    await Promise.resolve();
    expect(split.panel().collapsed).toBe(false);
    split.settled(DRAGGED);
    await Promise.resolve();
    expect(split.panel().collapsed).toBe(false);
    split.stop();
  });

  it.each([
    { held: true, folded: false },
    { held: false, folded: true },
  ])(
    'a settle nobody is said to have made opens a folded column: divider held $held, folded $folded',
    async ({ held, folded }) => {
      useListFold.getState().setListFolded(true);
      const split = mounted(true);
      pressed = held;
      split.panel().collapsed = false;
      split.report();
      split.settled(FITTED);
      await Promise.resolve();
      expect(split.panel().collapsed).toBe(folded);
      expect(fold()).toEqual({ listFolded: folded, listRailed: folded });
      split.stop();
    },
  );

  it('a press that moves nothing makes no fold of a squeeze from before it', () => {
    const split = mounted();
    split.squeeze(true);
    pressed = true;
    split.settled(FITTED);
    expect(fold()).toEqual({ listFolded: false, listRailed: true });
    split.stop();
  });

  it('a split mounted on a rail nobody asks for opens at the width it is known by, at once', () => {
    const split = mounted();
    split.mount(true);
    expect(split.panel()).toMatchObject({ collapsed: false, pct: 36 });
    split.stop();
  });

  it('a split mounted with no room for its column leaves it on its rail', () => {
    fits = false;
    const split = mounted(true);
    vi.advanceTimersByTime(1000);
    expect(split.panel().collapsed).toBe(true);
    expect(fold()).toEqual({ listFolded: false, listRailed: true });
    // Asked for from its rail, it opens in what room there is.
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(1000);
    expect(split.panel().collapsed).toBe(false);
    split.stop();
  });
});
