import { nearestFocusable, type TreeNode } from '@renderer/lib';

/** What `RowFocus` needs of a row's element. */
export interface RowElement {
  focus(options?: FocusOptions): void;
  closest(selector: string): unknown;
}

/**
 * A roving list's row elements, and the focus between them (`useRovingList`
 * drives it from React, so it tests in Node):
 *
 * - `attach(key, index, el)` is a row's ref: an element as it mounts, null
 *   as it goes (React 19 calls it with null and then the new element on
 *   every render a ref callback changes; the pair cancels out). A VirtualList
 *   ghost (`data-ghost`: a removed row still covering) is never a row.
 * - `focus(key)` focuses a row now, or as it attaches; a wait the row never
 *   ends is dropped (`expire`), so it can't take the focus from elsewhere later.
 * - The row that had the focus going is remembered with its place;
 *   `refocusAt(nodes)` says, after the render, which row to focus instead: the
 *   one now at that place, if the row left the list (staged, discarded,
 *   deleted) and the focus fell to the page. A row that only scrolled out of
 *   a windowed list's window is still in `nodes`: nothing to refocus.
 */
export class RowFocus {
  private readonly elements = new Map<string, RowElement>();
  private pending: string | null = null;
  private lost: { key: string; index: number } | null = null;

  constructor(
    /** The element with the focus now. */
    private readonly active: () => unknown,
    /** The focus is on the page itself, nowhere in particular. */
    private readonly onPage: () => boolean,
  ) {}

  attach(key: string, index: number, el: RowElement | null): void {
    if (!el) {
      const had = this.elements.get(key);
      if (had && had === this.active()) this.lost = { key, index };
      this.elements.delete(key);
      return;
    }
    if (el.closest('[data-ghost]')) return;
    this.elements.set(key, el);
    if (this.lost?.key === key) this.lost = null;
    if (this.pending !== key) return;
    this.pending = null;
    el.focus();
  }

  focus(key: string): void {
    const el = this.elements.get(key);
    this.pending = el ? null : key;
    el?.focus();
  }

  /** The wait for `key` to attach is over. */
  expire(key: string): void {
    if (this.pending === key) this.pending = null;
  }

  /** The row to focus now that the focused one left the list, or -1. */
  refocusAt(nodes: readonly TreeNode[]): number {
    const lost = this.lost;
    this.lost = null;
    if (!lost || nodes.some((n) => n.key === lost.key) || !this.onPage()) return -1;
    return nearestFocusable(nodes, lost.index);
  }
}
