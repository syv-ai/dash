import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldFrame } from '@renderer/ui/components';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import { tags } from '@renderer/ui/__tests__/helpers/markup';
import { useEditorTabs } from '../editorTabsStore';
import { createTreePanel } from '../treePanel';

/*
 * The file tree column's panel against a fake handle: the remembered fold
 * eases it while followed, and its crossing holds its content.
 */

const RAIL = 40;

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
  useEditorTabs.setState({ treeCollapsed: false });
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
    useEditorTabs.setState({ treeCollapsed: true });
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
    useEditorTabs.setState({ treeCollapsed: true });
    stop();
    expect(vi.getTimerCount()).toBe(0);
    useEditorTabs.setState({ treeCollapsed: false });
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
    tree.cross(false);
    expect(tree.shown.get().held).toBeNull();
    // A drag shuts it: the library collapses it, the flag never eased it.
    panel.collapsed = true;
    tree.cross(true);
    expect(tree.shown.get()).toMatchObject({ folded: true, held: null });
    panel.collapsed = false;
    tree.cross(false);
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
    tree.cross(false);
    // The toggle folds it; the panel says so as it reaches the rail.
    useEditorTabs.setState({ treeCollapsed: true });
    vi.advanceTimersByTime(16);
    tree.cross(true);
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
    useEditorTabs.setState({ treeCollapsed: true });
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
    useEditorTabs.setState({ treeCollapsed: true });
    useEditorTabs.setState({ treeCollapsed: false });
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
    tree.cross(false);
    const renders = vi.fn();
    const off = tree.shown.subscribe(renders);
    tree.cross(false);
    expect(renders).not.toHaveBeenCalled();
    panel.collapsed = true;
    tree.cross(true);
    expect(renders).toHaveBeenCalledOnce();
    off();
    stop();
  });
});
