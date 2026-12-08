import type { Teardown } from '@renderer/platform';

/** The kinds of region that hold focus; a command's `panes` names them. */
export type PaneKind =
  | 'appSidebar'
  | 'agentTerminal'
  | 'shellDrawer'
  | 'editor'
  | 'sidebarList'
  | 'details';

/** One pane on screen: 'appSidebar', 'agent', 'drawer', 'editor:0', 'list', 'details'. */
export type PaneId = string;

/** Command id → what the pane does for it; absent: the pane has nothing to do for it. */
export type Handlers = Readonly<Record<string, (() => void) | undefined>>;

export interface Pane {
  id: PaneId;
  kind: PaneKind;
  el: HTMLElement;
  /** Put DOM focus on its cursor; absent: the default. */
  focus?: () => void;
  /** The widget keeps this key (the terminal's own shortcuts). */
  owns?: (e: KeyboardEvent) => boolean;
  handlers?: () => Handlers;
}

// Each id's registrations, latest last: a pane mounted twice (StrictMode, or
// a terminal shown again in a modal) is the latest one, and the earlier comes
// back when the latest unmounts.
const panes = new Map<PaneId, Pane[]>();

/** The panes on screen, and which one holds DOM focus. */
export const focus = {
  /** A second registration of an id replaces the first until its teardown. */
  register(pane: Pane): Teardown {
    panes.set(pane.id, [...(panes.get(pane.id) ?? []), pane]);
    return () => {
      const left = (panes.get(pane.id) ?? []).filter((p) => p !== pane);
      if (left.length > 0) panes.set(pane.id, left);
      else panes.delete(pane.id);
    };
  },

  /** The pane holding DOM focus, read from the page at the call so it is never stale. */
  pane(): Pane | null {
    const host = document.activeElement?.closest<HTMLElement>('[data-pane]');
    const id = host?.dataset.pane;
    const pane = id === undefined ? undefined : focus.get(id);
    return pane && pane.el === host ? pane : null;
  },

  get(id: PaneId): Pane | undefined {
    return panes.get(id)?.at(-1);
  },
};
