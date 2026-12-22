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

function fakePanel(collapsed = false) {
  const panel = {
    collapsed,
    isCollapsed: () => panel.collapsed,
    collapse: vi.fn(() => void (panel.collapsed = true)),
    expand: vi.fn(() => void (panel.collapsed = false)),
    getSize: () => ({
      asPercentage: panel.collapsed ? 4 : 30,
      inPixels: panel.collapsed ? 40 : 300,
    }),
  };
  return panel;
}

beforeEach(() => {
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
    const tree = createTreePanel(RAIL, false);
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
    const tree = createTreePanel(RAIL, false);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    const stop = tree.follow();
    useListFold.getState().setListFolded(true);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    useListFold.getState().setListFolded(false);
    vi.advanceTimersByTime(1000);
    expect(panel.collapse).not.toHaveBeenCalled();
    expect(panel.expand).not.toHaveBeenCalled();
  });

  it('a crossing with no ease (a drag) holds nothing', () => {
    const tree = createTreePanel(RAIL, false);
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
    const tree = createTreePanel(RAIL, false);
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

  it('a panel that mounts after the flag moved is eased to the flag', () => {
    const tree = createTreePanel(RAIL, false);
    const stop = tree.follow();
    // The flag folds while the split has still to commit: no handle yet.
    useListFold.getState().setListFolded(true);
    const panel = fakePanel();
    tree.panelRef.current = panel as unknown as PanelImperativeHandle;
    tree.resized({ inPixels: 300, asPercentage: 30 });
    vi.advanceTimersByTime(16);
    expect(panel.collapse).toHaveBeenCalledOnce();
    // Only its first size lines it up.
    tree.resized({ inPixels: 40, asPercentage: 4 });
    vi.advanceTimersByTime(1000);
    expect(panel.collapse).toHaveBeenCalledOnce();
    stop();
  });

  it('the flag back before the ease begins leaves it not easing', () => {
    const tree = createTreePanel(RAIL, false);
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
    const tree = createTreePanel(RAIL, false);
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
    const tree = createTreePanel(RAIL, useListFold.getState().listFolded);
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

  it('a column with no room to open stays on its rail, and says so', () => {
    const split = mounted();
    split.squeeze(true);
    split.panel().expand.mockImplementation(() => {});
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

  it('a press on the divider of a squeezed column makes no fold', () => {
    const split = mounted();
    split.squeeze(true);
    split.settled(DRAGGED);
    expect(fold().listFolded).toBe(false);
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
});
