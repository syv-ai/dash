import { useState } from 'react';
import { create } from 'zustand';
import {
  clock,
  createWatch,
  onSelect,
  storage,
  useWatch,
  type StorageKey,
  type Unsubscribe,
} from '@renderer/platform';
import { heldAcrossRail, type Held } from '@renderer/lib';
import { panelEaseMs, type PanelImperativeHandle, type PanelSize } from '@renderer/ui/primitives';
import { createSignal, useSignal, type Signal } from './binding/signal';

/*
 * The editor's list column (the file tree, or History's list) as a panel:
 * the remembered fold (`useListFold`, one flag for every editor), what it does
 * to the panel outside React, and the hook a host spreads on its
 * `ResizablePanel`. The fold is set from the toggle at the start of the
 * editor's tab strip, and by dragging the column shut.
 */

/** The list column is folded away ('1'), in every workspace. The key keeps
 *  its first name, so a fold stored by an earlier build still reads. */
const LIST_FOLDED: StorageKey<boolean> = {
  name: 'dash:editor-tree-collapsed',
  decode: (raw) => raw === '1',
  encode: (folded) => (folded ? '1' : '0'),
};

interface ListFoldState {
  /** The editor's list column is folded to its rail (every workspace's). */
  listFolded: boolean;
  setListFolded(folded: boolean): void;
}

/** The remembered fold of the editor's list column. */
export const useListFold = create<ListFoldState>((set, get) => ({
  // The stored fold comes in with `restoreListFolded`, not on import.
  listFolded: false,
  setListFolded: (folded) => {
    if (get().listFolded === folded) return;
    set({ listFolded: folded });
    storage.set(LIST_FOLDED, folded);
  },
}));

/** Bring back the stored fold of the editor's list column (the editor module's init). */
export function restoreListFolded(): void {
  useListFold.setState({ listFolded: storage.get(LIST_FOLDED) });
}

/*
 * The panel outside React: what the fold does to it, and the hold its
 * content takes as it crosses to or from the rail. One per `useTreePanel`,
 * following the flag while mounted (`treePanelFollows`); every timer it
 * starts stops with it.
 */

export interface TreePanelShown {
  /** The panel eases its size changes (the toggle drove it). */
  animate: boolean;
  /** Its content's hold while it crosses to or from the rail. */
  held: Held | null;
  /** Folded as the panel is, not as the flag asks (see `cross`). */
  folded: boolean;
}

export interface TreePanel {
  readonly id: number;
  readonly panelRef: { current: PanelImperativeHandle | null };
  readonly shown: Signal<TreePanelShown>;
  /** The panel crossed to (`folded`) or from its rail. */
  cross(folded: boolean): void;
  resized(size: { inPixels: number; asPercentage: number }): void;
  /** Ease the panel to the flag as it changes, until the returned stop. */
  follow(): Unsubscribe;
  /** A panel as a key (`useWatch` compares keys as JSON): its id. */
  toJSON(): number;
}

let nextId = 0;

/** A tree panel whose rail is `collapsedSize` px, starting folded or not. */
export function createTreePanel(collapsedSize: number, folded: boolean): TreePanel {
  const panelRef: TreePanel['panelRef'] = { current: null };
  const shown = createSignal<TreePanelShown>({ animate: false, held: null, folded });
  // A patch that changes nothing keeps the value, so its readers don't
  // render again.
  const patch = (next: Partial<TreePanelShown>) => {
    const now = shown.get();
    const keys = Object.keys(next) as (keyof TreePanelShown)[];
    if (keys.every((key) => Object.is(now[key], next[key]))) return;
    shown.set({ ...now, ...next });
  };
  // The open width (px) and the split's (px), as the panel last reported
  // them; `folded` as of the last crossing (null before the first, the
  // mount's own, which holds nothing).
  const extent: { openPx: number; groupPx: number; folded: boolean | null } = {
    openPx: 0,
    groupPx: 0,
    folded: null,
  };
  let stopEase: Unsubscribe = () => {};
  let stopHold: Unsubscribe = () => {};
  let following = false;
  // The handle the panel last reported its size through: a new one is a
  // panel that mounted since, perhaps after the flag moved.
  let attached: PanelImperativeHandle | null = null;

  /** Ease the panel to `collapsed`, if it isn't there already. */
  const drive = (collapsed: boolean) => {
    stopEase();
    const panel = panelRef.current;
    if (!panel || panel.isCollapsed() === collapsed) {
      // Back where it is before the ease began: nothing eases.
      patch({ animate: false });
      return;
    }
    patch({ animate: true });
    // Let the ease attribute land before the size changes.
    const frame = requestAnimationFrame(() => (collapsed ? panel.collapse() : panel.expand()));
    const done = clock.after(panelEaseMs() + 20, () => patch({ animate: false }));
    stopEase = () => {
      cancelAnimationFrame(frame);
      done();
    };
  };

  const id = ++nextId;
  return {
    id,
    toJSON: () => id,
    panelRef,
    shown,
    cross(next) {
      // Folded as the panel is: the flag leads the panel by a frame or two
      // (the toggle, the rail's click), and content unhidden on the flag
      // showed squeezed into the rail's width before its hold landed. This
      // turns over with the hold, in one render.
      // Only a crossing the toggle eases holds: a drag (the library's own)
      // follows the pointer, so its content has nothing to wait for.
      const was = extent.folded;
      extent.folded = next;
      if (was === null || !shown.get().animate || panelEaseMs() === 0) {
        patch({ folded: next });
        return;
      }
      // From the layout: the DOM is still easing.
      const pct = panelRef.current?.getSize().asPercentage ?? 0;
      const held = heldAcrossRail(
        { px: was ? collapsedSize : extent.openPx, collapsed: was },
        { px: (pct / 100) * extent.groupPx, collapsed: next },
      );
      patch(held ? { folded: next, held } : { folded: next });
      if (!held) return;
      stopHold();
      stopHold = clock.after(panelEaseMs(), () => patch({ held: null }));
    },
    resized(size) {
      if (size.asPercentage > 0) extent.groupPx = (size.inPixels * 100) / size.asPercentage;
      // Folding, the layout is collapsed from the first frame: the width kept
      // is the one it had open.
      if (panelRef.current?.isCollapsed() === false) extent.openPx = size.inPixels;
      // Its first size since it mounted: the flag may have moved while it had
      // no handle to drive (the split still to commit), so it mounted as the
      // flag was; line it up.
      if (panelRef.current && panelRef.current !== attached) {
        attached = panelRef.current;
        if (following) drive(useListFold.getState().listFolded);
      }
    },
    follow() {
      following = true;
      const off = onSelect(useListFold, (s) => s.listFolded, drive, { immediate: true });
      return () => {
        following = false;
        off();
        stopEase();
        stopHold();
      };
    },
  };
}

/** A tree panel follows the flag while it is mounted (`useWatch`). */
export const treePanelFollows = createWatch<TreePanel>({
  key: (panel) => String(panel.id),
  start: (panel) => panel.follow(),
});

/** Props for the `ResizablePanel` holding the list column: collapsible to
 *  `collapsedSize` (px; the host's rail), easing when the toggle drives it,
 *  and kept in step with the remembered fold. `held`: its content's hold
 *  while it crosses to or from the rail (`ui/HeldFrame`). */
export function useTreePanel(collapsedSize: number) {
  // At mount the panel takes the flag without easing; after, the flag eases
  // it there, while mounted.
  const [tree] = useState(() => createTreePanel(collapsedSize, useListFold.getState().listFolded));
  const [startFolded] = useState(() => tree.shown.get().folded);
  useWatch(treePanelFollows, tree);
  const { animate, held, folded } = useSignal(tree.shown);

  const set = (next: boolean) => useListFold.getState().setListFolded(next);
  return {
    held,
    // Its rail shows once it has folded and until it unfolds.
    railed: folded && !held,
    panelRef: tree.panelRef,
    animate,
    collapsible: true,
    collapsedSize,
    ...(startFolded ? { defaultSize: collapsedSize } : {}),
    onResize: (size: PanelSize) => tree.resized(size),
    onCollapse: () => {
      tree.cross(true);
      set(true);
    },
    onExpand: () => {
      tree.cross(false);
      set(false);
    },
  };
}
