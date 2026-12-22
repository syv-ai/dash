import { useRef, useState } from 'react';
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
 * Only the person's move of the divider writes the fold from here (`settled`).
 * The panel's own reports say where it rests, not who moved it there: a
 * squeeze by the shell's motion and a mount cross the rail too. A fold asked
 * for holds: a column the split opens under it folds again, except under the
 * person's press on the divider, which is theirs until it ends.
 */

/** How the column opens in the split as it is now. */
export interface TreeOpening {
  /** Its width there, a share (%) of the split. */
  pct: number;
  /** The split has room for its least width. */
  fits: boolean;
}

/** What a tree panel is made for. */
interface TreePanelHost {
  panelRef: { current: PanelImperativeHandle | null };
  /** The rail's width (px). */
  collapsedSize: number;
  /** How the column opens in a split `groupPx` wide, by the widths Dash knows:
   *  the library has none for a panel it mounted on its rail or snapped
   *  there, and its `expand()` then opens at the least. */
  opening(groupPx: number): TreeOpening;
  /** The flag folds the column from this share (%) of the split. */
  onFold(fromPct: number): void;
  /** The person holds the divider. */
  pressed(): boolean;
}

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
  readonly shown: Signal<TreePanelShown>;
  /** The panel crossed to (`folded`) or from its rail, or mounted there. */
  cross(folded: boolean, report: PanelReport): void;
  /** The split's layout settled (the group's `onLayoutChanged`): after a drag
   *  or a key on the divider, or under a press still held on it, a fold or
   *  unfold it made is the person's. */
  settled(change: { isUserInteraction: boolean }): void;
  resized(size: { inPixels: number; asPercentage: number }): void;
  /** Ease the panel to the flag as it changes, until the returned stop. */
  follow(): Unsubscribe;
  /** A panel as a key (`useWatch` compares keys as JSON): its id. */
  toJSON(): number;
}

let nextId = 0;

/** A tree panel in its host, starting folded or not. */
export function createTreePanel(
  { panelRef, collapsedSize, opening, onFold, pressed }: TreePanelHost,
  folded: boolean,
): TreePanel {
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
  // On its rail as the split last settled: what a settle crossed from. A
  // crossing is reported (`cross`) before a drag settles, so not `shown.folded`.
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

  /** How a panel on its rail opens; the split's width is by its layout, as
   *  the panel reports no size while the rail's stays the same. */
  const openingOf = (panel: PanelImperativeHandle): TreeOpening =>
    opening((collapsedSize * 100) / panel.getSize().asPercentage);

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
      // Unmounted since, with its split.
      if (panelRef.current !== panel) return;
      // The split may have taken it there since: at its rail there is no width
      // to fold from, and open it has one.
      if (panel.isCollapsed() !== collapsed) {
        if (collapsed) {
          onFold(panel.getSize().asPercentage);
          panel.collapse();
        } else panel.resize(`${openingOf(panel).pct}%`);
      }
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

  /** The mounted panel to the fold asked for, at once: it lands with its
   *  split. One with no room to open in is left on its rail. */
  const lineUp = () => {
    const { listFolded } = useListFold.getState();
    const panel = panelRef.current;
    stopEase();
    patch({ animate: false });
    if (listFolded) panel?.collapse();
    else if (panel?.isCollapsed()) {
      const { pct, fits } = openingOf(panel);
      if (fits) panel.resize(`${pct}%`);
    }
    noteRail();
  };

  /** Fold a column the split opened under the fold asked for. A microtask
   *  later: the library reports a mount's layout from the effect that makes it,
   *  before the panel can move. */
  const holdFold = () =>
    queueMicrotask(() => {
      const panel = panelRef.current;
      if (moving || !panel || panel.isCollapsed() || !useListFold.getState().listFolded) return;
      panel.collapse();
      noteRail();
    });

  const id = ++nextId;
  return {
    id,
    toJSON: () => id,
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
      const crossed = now !== settledFolded;
      settledFolded = now;
      // The column showing can change its panel's least width, and the library
      // then drops the drag that showed it and settles as if nobody had moved it.
      if (isUserInteraction || (pressed() && crossed)) useListFold.getState().setListFolded(now);
      else if (!pressed()) holdFold();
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
        if (following) lineUp();
      }
    },
    follow() {
      following = true;
      if (panelRef.current && panelRef.current === attached) lineUp();
      else {
        // It lines up with its first size; till then, where it was is another
        // split's.
        const { listFolded, setListRailed } = useListFold.getState();
        setListRailed(listFolded);
      }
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
export function useTreePanel(host: TreePanelHost) {
  const { panelRef, collapsedSize } = host;
  const latest = useRef(host);
  latest.current = host;
  // At mount the panel takes the flag without easing; after, the flag eases
  // it there, while mounted.
  const [tree] = useState(() =>
    createTreePanel(
      {
        panelRef,
        collapsedSize,
        opening: (groupPx) => latest.current.opening(groupPx),
        onFold: (fromPct) => latest.current.onFold(fromPct),
        pressed: () => latest.current.pressed(),
      },
      useListFold.getState().listFolded,
    ),
  );
  const [startFolded] = useState(() => tree.shown.get().folded);
  useWatch(treePanelFollows, tree);
  const { animate, held, folded } = useSignal(tree.shown);

  return {
    held,
    onSettled: tree.settled,
    // Its rail shows once it has folded and until it unfolds.
    railed: folded && !held,
    panelRef,
    animate,
    collapsible: true,
    collapsedSize,
    ...(startFolded ? { defaultSize: collapsedSize } : {}),
    onResize: (size: PanelSize) => tree.resized(size),
    onCollapse: (report: PanelReport) => tree.cross(true, report),
    onExpand: (report: PanelReport) => tree.cross(false, report),
  };
}
