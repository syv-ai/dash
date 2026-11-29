import type * as React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { tabStopKey, treeKey, type TreeNode } from '@renderer/lib';
import { RowFocus } from './rowFocus';

/** Frames a row `focusRow` scrolled to has to render before the wait ends. */
const PENDING_FRAMES = 3;

/**
 * A list's roving focus, `lib/treeNav`'s model (`Tree`, the commit graph):
 * one Tab stop (the row last focused while it is shown, else the selected
 * one, else the first); the arrow keys and Home/End move the focus, Right and
 * Left open and close a branch (`onToggle`).
 *
 * - `focusRow(index)` scrolls a windowed list to a row (`scrollToIndex`) and
 *   focuses it, as it renders if it isn't yet; `scrollTo(index)` only scrolls.
 * - A row takes `rowRef(key)`, `data-key={key}`, tabIndex 0 when it is
 *   `tabStop` (else -1), and calls `focused(key)` as it takes the focus; the
 *   list takes `onKeyDown`.
 * - When the focused row leaves the list (Space stages a file, a discard, a
 *   task deleted), the focus would fall to the page, where the arrows reach
 *   nothing: it goes to the row now in its place (`RowFocus`).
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
  const rows = useRef<RowFocus | null>(null);
  rows.current ??= new RowFocus(
    () => document.activeElement,
    () => document.activeElement === document.body,
  );
  const tabStop = tabStopKey(nodes, focusKey, selectedIndex);

  const scrollTo = (index: number) => scrollToIndex?.(index);
  const focusRow = (index: number) => {
    const key = nodes[index]!.key;
    setFocusKey(key);
    scrollTo(index);
    rows.current!.focus(key);
    let frames = PENDING_FRAMES;
    const tick = () => (--frames > 0 ? requestAnimationFrame(tick) : rows.current!.expire(key));
    requestAnimationFrame(tick);
  };

  useLayoutEffect(() => {
    const index = rows.current!.refocusAt(nodes);
    if (index >= 0) focusRow(index);
  });

  // Called with null by the render that drops it, so `nodes` here is the
  // list the row was in: its place there is where the focus goes back to.
  const rowRef = (key: string) => (el: HTMLElement | null) =>
    rows.current!.attach(
      key,
      nodes.findIndex((n) => n.key === key),
      el,
    );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const index = nodes.findIndex((n) => n.key === (e.target as HTMLElement).dataset.key);
    const action = index < 0 ? null : treeKey(nodes, index, e.key);
    if (!action) return;
    e.preventDefault();
    if ('focus' in action) focusRow(action.focus);
    else onToggle?.(action.toggle);
  };

  return { tabStop, focusRow, scrollTo, rowRef, focused: setFocusKey, onKeyDown };
}
