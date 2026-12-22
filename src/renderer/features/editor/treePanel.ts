import { useState } from 'react';
import { clock, createWatch, onSelect, useWatch, type Unsubscribe } from '@renderer/platform';
import { heldAcrossRail, type Held } from '@renderer/lib';
import {
  panelEaseMs,
  type PanelImperativeHandle,
  type PanelReport,
  type PanelSize,
} from '@renderer/ui/primitives';
import { createSignal, useSignal, type Signal } from './binding/signal';
import { useListFold } from './listFoldStore';

/*
 * The editor's list column (the file tree, or History's list) as a panel:
 * what the remembered fold (`useListFold`) does to it outside React, and the
 * hook a host spreads on its `ResizablePanel`.
 */

/*
 * The panel outside React: what the fold does to it, and the hold its
 * content takes as it crosses to or from the rail. One per `useTreePanel`,
 * following the flag while mounted (`treePanelFollows`); every timer it
 * starts stops with it.
 *
 * Only the person's drag of the divider writes the fold from here (`settled`).
 * The panel's own reports say where it rests, not who moved it there: a
 * squeeze by the shell's motion and a mount cross the rail too.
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
  /** The panel crossed to (`folded`) or from its rail, or mounted there. */
  cross(folded: boolean, report: PanelReport): void;
  /** The split's layout settled (the group's `onLayoutChanged`): after a drag
   *  or a key on the divider, a fold or unfold it made is the person's. */
  settled(change: { isUserInteraction: boolean }): void;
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
  // The open width (px) and the split's (px), as the panel last reported them.
  const extent = { openPx: 0, groupPx: 0 };
  // Whether the panel was on its rail when the layout last settled. The library
  // settles nothing during a drag, so at its end this is from before it.
  let settledFolded = folded;
  let stopEase: Unsubscribe = () => {};
  let stopHold: Unsubscribe = () => {};
  let following = false;
  // A move the flag asked for is still to run: until it has, where the panel
  // rests is out of date.
  let moving = false;
  // The handle the panel last reported its size through: a new one is a
  // panel that mounted since, perhaps after the flag moved.
  let attached: PanelImperativeHandle | null = null;

  /** Say where the panel rests, once no move is owed. */
  const noteRail = () => {
    const panel = panelRef.current;
    if (panel && !moving) useListFold.getState().setListRailed(panel.isCollapsed());
  };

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
    moving = true;
    // Let the ease attribute land before the size changes.
    const frame = requestAnimationFrame(() => {
      moving = false;
      if (collapsed) panel.collapse();
      else panel.expand();
      // A split too narrow for the column leaves it on its rail.
      noteRail();
    });
    const done = clock.after(panelEaseMs() + 20, () => patch({ animate: false }));
    stopEase = () => {
      moving = false;
      cancelAnimationFrame(frame);
      done();
    };
  };

  /** The panel to the fold asked for, whatever moved it since. */
  const lineUp = () => {
    const { listFolded, setListRailed } = useListFold.getState();
    setListRailed(listFolded);
    drive(listFolded);
  };

  const id = ++nextId;
  return {
    id,
    toJSON: () => id,
    panelRef,
    shown,
    cross(next, { mount }) {
      noteRail();
      // Folded as the panel is: the flag leads the panel by a frame or two
      // (the toggle, the rail's click), and content unhidden on the flag
      // showed squeezed into the rail's width before its hold landed. This
      // turns over with the hold, in one render.
      // Only a crossing the toggle eases holds: a drag (the library's own)
      // follows the pointer, so its content has nothing to wait for. Nor has a
      // mount's, which moved nothing.
      if (mount || !shown.get().animate || panelEaseMs() === 0) {
        patch({ folded: next });
        return;
      }
      // From the layout: the DOM is still easing.
      const pct = panelRef.current?.getSize().asPercentage ?? 0;
      const held = heldAcrossRail(
        { px: next ? extent.openPx : collapsedSize, collapsed: !next },
        { px: (pct / 100) * extent.groupPx, collapsed: next },
      );
      patch(held ? { folded: next, held } : { folded: next });
      if (!held) return;
      stopHold();
      stopHold = clock.after(panelEaseMs(), () => patch({ held: null }));
    },
    settled({ isUserInteraction }) {
      const panel = panelRef.current;
      if (!panel) return;
      const now = panel.isCollapsed();
      // A press that moved nothing settles too, and made no fold.
      if (isUserInteraction && now !== settledFolded) useListFold.getState().setListFolded(now);
      settledFolded = now;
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
        settledFolded = attached.isCollapsed();
        if (following) lineUp();
      }
    },
    follow() {
      following = true;
      lineUp();
      const off = onSelect(useListFold, (s) => s.listRailed, drive);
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
 *  while it crosses to or from the rail (`ui/HeldFrame`). `onSettled`: for the
 *  split's `onLayoutChanged`. */
export function useTreePanel(collapsedSize: number) {
  // At mount the panel takes the flag without easing; after, the flag eases
  // it there, while mounted.
  const [tree] = useState(() => createTreePanel(collapsedSize, useListFold.getState().listFolded));
  const [startFolded] = useState(() => tree.shown.get().folded);
  useWatch(treePanelFollows, tree);
  const { animate, held, folded } = useSignal(tree.shown);

  return {
    held,
    onSettled: tree.settled,
    // Its rail shows once it has folded and until it unfolds.
    railed: folded && !held,
    panelRef: tree.panelRef,
    animate,
    collapsible: true,
    collapsedSize,
    ...(startFolded ? { defaultSize: collapsedSize } : {}),
    onResize: (size: PanelSize) => tree.resized(size),
    onCollapse: (report: PanelReport) => tree.cross(true, report),
    onExpand: (report: PanelReport) => tree.cross(false, report),
  };
}
