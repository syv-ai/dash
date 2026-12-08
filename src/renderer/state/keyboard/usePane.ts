import { useCallback, useInsertionEffect, useRef } from 'react';
import { focus as panes, type Handlers, type Pane, type PaneId } from './focus';

export type PaneOptions = Omit<Pane, 'el' | 'handlers'> & {
  handlers?: Handlers;
  /** Registered only while shown. Default true. */
  shown?: boolean;
};

/** What a pane's root element spreads; a root with classes of its own joins `className` into them. */
export interface PaneProps {
  ref: (el: HTMLElement | null) => (() => void) | undefined;
  'data-pane': PaneId;
  /** Its edge line, shown while focus came to it by key. */
  className: string;
}

/** Registers the element it is spread on as a pane while it is mounted and shown. */
export function usePane({ id, kind, shown = true, ...live }: PaneOptions): PaneProps {
  // The callbacks change every render; the registration reads the latest
  // through this ref instead of registering again. Set before the commit
  // attaches refs, so the first registration already sees them.
  const latest = useRef(live);
  useInsertionEffect(() => {
    latest.current = live;
  });
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el || !shown) return undefined;
      return panes.register({
        id,
        kind,
        el,
        get focus() {
          return latest.current.focus;
        },
        get owns() {
          return latest.current.owns;
        },
        handlers: () => latest.current.handlers ?? {},
      });
    },
    [id, kind, shown],
  );
  return { ref, 'data-pane': id, className: 'pane-edge' };
}
