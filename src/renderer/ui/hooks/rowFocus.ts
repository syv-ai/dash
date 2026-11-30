import { nearestFocusable, type TreeNode } from '@renderer/lib';

/** What `RowFocus` needs of a row's element. */
export interface RowElement {
  focus(options?: FocusOptions): void;
  closest(selector: string): unknown;
  contains(other: unknown): boolean;
}

/** A row's list, which stays as the row goes. */
const LIST = '[role=tree], [role=list]';

/** What `RowFocus` reads of the page and the list, and how it acts on them. */
export interface RowFocusHost {
  /** The element with the focus now. */
  active(): unknown;
  /**
   * The focus is nowhere in particular: on the page, or on an element around
   * `list` (a dialog's focus trap takes it there as a focused row goes,
   * sometimes before `later` runs).
   */
  onPage(list: unknown): boolean;
  /** The rows as last committed. */
  nodes(): readonly TreeNode[];
  /**
   * Run once the commit under way is over (every component's, not only the
   * list's): a microtask, as React runs a commit's refs in one task. A
   * `<ViewTransition>` would break that premise: it holds a commit's
   * mutations back until the browser's snapshot, past the microtask.
   */
  later(run: () => void): void;
  /** Focus the row at `index` of `nodes()`. */
  refocus(index: number): void;
}

/**
 * A roving list's row elements, and the focus between them (`useRovingList`
 * drives it from React, so it tests in Node):
 *
 * - `attach(key, el)` as a row's element mounts, `detach(key, el)` as it
 *   goes (a ref and its cleanup); a detach of an element that isn't the
 *   key's row (a replaced one) changes nothing. A VirtualList ghost
 *   (`data-ghost`: a removed row still covering) is never a row.
 * - `focus(key)` focuses a row now, or as it attaches; the wait has a token,
 *   and `expire(token)` ends it if no later `focus` replaced it, so a row
 *   that never renders can't take the focus from elsewhere later.
 * - A row going while the focus is in it is a loss, resolved after the
 *   commit: when the row left the list (staged, discarded, deleted) and the
 *   focus fell to the page (`onPage`), the row now at its place takes it. A
 *   row that only scrolled out of a windowed list's window is still in
 *   `nodes()`: the loss ends there, and its later removal grabs nothing.
 */
export class RowFocus {
  private readonly elements = new Map<string, RowElement>();
  private pending: { key: string; token: number } | null = null;
  private tokens = 0;

  constructor(private readonly host: RowFocusHost) {}

  attach(key: string, el: RowElement): void {
    if (el.closest('[data-ghost]')) return;
    this.elements.set(key, el);
    if (this.pending?.key !== key) return;
    this.pending = null;
    el.focus();
  }

  detach(key: string, el: RowElement): void {
    if (this.elements.get(key) !== el) return;
    this.elements.delete(key);
    if (el.contains(this.host.active())) this.lost(key, el.closest(LIST));
  }

  /** Focus the row for `key`; the token of the wait when it isn't rendered, else null. */
  focus(key: string): number | null {
    const el = this.elements.get(key);
    if (el) {
      this.pending = null;
      el.focus();
      return null;
    }
    this.pending = { key, token: ++this.tokens };
    return this.tokens;
  }

  /** The wait `focus` returned `token` for is over. */
  expire(token: number): void {
    if (this.pending?.token === token) this.pending = null;
  }

  private lost(key: string, list: unknown): void {
    // Detached in the commit, so `nodes()` is still the list the row was in.
    const index = this.host.nodes().findIndex((n) => n.key === key);
    this.host.later(() => {
      const nodes = this.host.nodes();
      if (nodes.some((n) => n.key === key) || !this.host.onPage(list)) return;
      const at = nearestFocusable(nodes, index);
      if (at >= 0) this.host.refocus(at);
    });
  }
}
