import type * as React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { tabStopKey, treeKey, type TreeNode } from '@renderer/lib';

/**
 * A list's roving focus, `lib/treeNav`'s model (`Tree`, the commit graph):
 * one Tab stop (the row last focused while it is shown, else the selected
 * one, else the first); the arrow keys and Home/End move the focus, Right and
 * Left open and close a branch (`onToggle`). It keeps the rows' elements:
 *
 * - `focusRow(index)` focuses a row, scrolling a windowed list to it first
 *   (`scrollToIndex`) and focusing it as it renders when it isn't yet.
 * - A row takes `rowRef(key)`, `data-key={key}`, tabIndex 0 when it is
 *   `tabStop` (else -1), and calls `focused(key)` as it takes the focus; the
 *   list spreads `listProps`.
 * - If the focused row goes while the focus is in the list (its row removed
 *   under it: an amend, a file deleted), the focus would fall to the page,
 *   where the arrows reach nothing; it moves to the Tab stop instead.
 */
export function useRovingList({
  nodes,
  selectedIndex,
  scrollToIndex,
  onToggle,
}: {
  /** Every row as the keys see it, in order. */
  nodes: readonly TreeNode[];
  /** The row that reads as current: the Tab stop until another is focused. */
  selectedIndex: number;
  /** A windowed list's scroll to a row, so it renders. */
  scrollToIndex?: (index: number) => void;
  /** Open or close a branch (Right, Left). */
  onToggle?: (index: number) => void;
}) {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  /** A row to focus as it renders. */
  const pendingFocus = useRef<string | null>(null);
  /** The focus is on a row or a control in the list. */
  const within = useRef(false);
  const tabStop = tabStopKey(nodes, focusKey, selectedIndex);

  const focusRow = (index: number) => {
    const key = nodes[index]!.key;
    setFocusKey(key);
    scrollToIndex?.(index);
    const el = elements.current.get(key);
    pendingFocus.current = el ? null : key;
    el?.focus();
  };

  useLayoutEffect(() => {
    if (!within.current || focusKey === null || nodes.some((n) => n.key === focusKey)) return;
    if (document.activeElement !== document.body) return;
    const index = nodes.findIndex((n) => n.key === tabStop);
    if (index >= 0) focusRow(index);
  });

  const rowRef = (key: string) => (el: HTMLElement | null) => {
    if (!el) {
      elements.current.delete(key);
      return;
    }
    elements.current.set(key, el);
    if (pendingFocus.current !== key) return;
    pendingFocus.current = null;
    el.focus();
  };

  const listProps = {
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const index = nodes.findIndex((n) => n.key === (e.target as HTMLElement).dataset.key);
      const action = index < 0 ? null : treeKey(nodes, index, e.key);
      if (!action) return;
      e.preventDefault();
      if ('focus' in action) focusRow(action.focus);
      else onToggle?.(action.toggle);
    },
    onFocus: () => {
      within.current = true;
    },
    // A blur that leaves the list for somewhere else in the page. Chromium
    // does blur a row removed under the focus (focusout, no relatedTarget),
    // but from a node React has already let go of, so the list never hears
    // it and the focus stays "within" for the refocus (scripts/smoke/
    // commitGraph.mjs records the events and pins both cases).
    onBlur: (e: React.FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) within.current = false;
    },
  };

  return { tabStop, focusRow, rowRef, focused: setFocusKey, listProps };
}
