import { clock, createWatch, onSelect, type Unsubscribe } from '@renderer/platform';
import { heldAcrossRail, panelEaseMs, type Held, type PanelImperativeHandle } from '@renderer/ui';
import { createSignal, type Signal } from './binding/signal';
import { useEditorTabs } from './editorTabsStore';

/*
 * The editor's file tree column as a panel, outside React: what the
 * remembered fold (`editorTabsStore.treeCollapsed`) does to it, and the
 * hold its content takes as it crosses to or from the rail. One per
 * `useTreePanel`, following the flag while mounted (`treePanelFollows`); every
 * timer it starts stops with it.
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
  /** The `ResizablePanel`'s handle. */
  readonly panelRef: { current: PanelImperativeHandle | null };
  readonly shown: Signal<TreePanelShown>;
  /** The panel crossed to (`folded`) or from its rail; `dragged`: into the
   *  rail, its content already faded out by the panel (`dragOpen`), so its
   *  rail comes at once. */
  cross(folded: boolean, dragged?: boolean): void;
  /** The panel's size as it reports it. */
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
  const patch = (next: Partial<TreePanelShown>) => shown.set({ ...shown.get(), ...next });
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

  /** Ease the panel to `collapsed`, if it isn't there already. */
  const drive = (collapsed: boolean) => {
    stopEase();
    const panel = panelRef.current;
    if (!panel || panel.isCollapsed() === collapsed) return;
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
    cross(next, dragged = false) {
      // Folded as the panel is: the flag leads the panel by a frame or two
      // (the toggle, the rail's click), and content unhidden on the flag
      // showed squeezed into the rail's width before its hold landed. This
      // turns over with the hold, in one render.
      patch({ folded: next });
      const was = extent.folded;
      extent.folded = next;
      if (was === null || dragged || panelEaseMs() === 0) return;
      // Where it is heading, from the layout (the DOM is still easing).
      const pct = panelRef.current?.getSize().asPercentage ?? 0;
      const held = heldAcrossRail(
        { px: was ? collapsedSize : extent.openPx, collapsed: was },
        { px: (pct / 100) * extent.groupPx, collapsed: next },
      );
      if (!held) return;
      patch({ held });
      stopHold();
      stopHold = clock.after(panelEaseMs(), () => patch({ held: null }));
    },
    resized(size) {
      if (size.asPercentage > 0) extent.groupPx = (size.inPixels * 100) / size.asPercentage;
      // Folding, the layout is collapsed from the first frame: the width kept
      // is the one it had open.
      if (panelRef.current?.isCollapsed() === false) extent.openPx = size.inPixels;
    },
    follow() {
      const off = onSelect(useEditorTabs, (s) => s.treeCollapsed, drive, { immediate: true });
      return () => {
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
