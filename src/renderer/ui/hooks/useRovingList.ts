import type * as React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tabStopKey, type TreeNode } from '@renderer/lib';
import { RowFocus, type RowAnchor } from './rowFocus';
import { RowKeys } from './rowKeys';

/** A focus trap around the list. */
const DIALOG = '[role=dialog], [role=alertdialog]';

/** Frames a row `focusRow` scrolled to has to render before the wait ends. */
const PENDING_FRAMES = 3;

/**
 * A list's roving focus and its keys, `lib/treeNav`'s grammar, the same in
 * every list (`Tree`, the commit graph, PRs, Threads): one Tab stop (the row
 * last focused while it is shown, else the selected one, else the first);
 * the arrow keys and Home/End move the focus, Right and Left open and close
 * a branch (`onToggle`), Space shows a row (`onShow`), Enter opens it
 * (`onOpen`), and typing jumps to the row whose label starts with it.
 *
 * - `focusRow(index)` scrolls a windowed list to a row (`scrollToIndex`) and
 *   focuses it, as it renders if it isn't yet; `scrollTo(index)` only scrolls.
 * - A row takes `rowRef(key)`, `data-key={key}`, tabIndex 0 when it is
 *   `tabStop` (else -1), and calls `focused(key)` as it takes the focus, or
 *   spreads `rowProps(key)`, which are all four; the list takes `onKeyDown`
 *   and `listRef`.
 * - When the focused row leaves the list (a file staged, a discard, a
 *   task deleted), the focus would fall to the page, where the arrows reach
 *   nothing: it goes to the row `anchor` names (`RowFocus`).
 */
export function useRovingList({
  nodes,
  selectedIndex,
  scrollToIndex,
  onToggle,
  onShow,
  onOpen,
  anchor = 'index',
}: {
  /** Every row as the keys see it, in order. */
  nodes: readonly TreeNode[];
  /** The row that reads as current: the Tab stop until another is focused. */
  selectedIndex: number;
  /** A windowed list's scroll to a row, so it renders. */
  scrollToIndex?: (index: number) => void;
  /** Open or close a branch (Right, Left; Space and Enter on it). */
  onToggle?: (index: number) => void;
  /** Space on a leaf: show it without leaving the list; absent, Space opens. */
  onShow?: (index: number) => void;
  /** Enter on a leaf: open it and go into what opened. */
  onOpen?: (index: number) => void;
  /** Where a gone row's focus goes; read once, as the list mounts. */
  anchor?: RowAnchor;
}) {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const tabStop = tabStopKey(nodes, focusKey, selectedIndex);

  // The list as committed: what a row's going is measured against, and
  // what a refocus after the commit reaches.
  const committed = useRef({ nodes, scrollToIndex });
  useLayoutEffect(() => {
    committed.current = { nodes, scrollToIndex };
  }, [nodes, scrollToIndex]);

  const listEl = useRef<HTMLElement | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const [list] = useState(() => {
    const scrollTo = (index: number) => committed.current.scrollToIndex?.(index);
    const focusRow = (index: number) => {
      const key = committed.current.nodes[index]!.key;
      setFocusKey(key);
      scrollTo(index);
      cancelAnimationFrame(frame.current);
      const token = rows.focus(key);
      if (token === null) return;
      let frames = PENDING_FRAMES;
      const tick = () => {
        if (--frames > 0) frame.current = requestAnimationFrame(tick);
        else rows.expire(token);
      };
      frame.current = requestAnimationFrame(tick);
    };
    const rows = new RowFocus(
      {
        active: () => document.activeElement,
        onPage: () => {
          const at = document.activeElement;
          if (at === document.body) return true;
          // Radix's FocusScope sees the focused row go (a MutationObserver) and
          // moves the focus to its dialog, sometimes before `later` runs.
          const list = listEl.current;
          return !!at && !!list && at.contains(list) && at.matches(DIALOG);
        },
        nodes: () => committed.current.nodes,
        later: (run) => queueMicrotask(run),
        refocus: focusRow,
      },
      anchor,
    );
    // One callback per key, so a render hands React the same ref and only a
    // row's mount and unmount reach `rows`.
    const refs = new Map<string, React.RefCallback<HTMLElement>>();
    const rowRef = (key: string) => {
      let ref = refs.get(key);
      if (!ref) {
        ref = (el: HTMLElement) => {
          rows.attach(key, el);
          return () => rows.detach(key, el);
        };
        refs.set(key, ref);
      }
      return ref;
    };
    const listRef = (el: HTMLElement | null) => {
      // The focus tracker leaves a loss inside a list that stays to the list.
      el?.setAttribute('data-roving-list', '');
      listEl.current = el;
    };
    return { focusRow, scrollTo, rowRef, listRef, refs, keys: new RowKeys() };
  });
  const { focusRow, scrollTo, rowRef, listRef, refs, keys } = list;
  useEffect(() => {
    const keys = new Set(nodes.map((n) => n.key));
    for (const key of refs.keys()) if (!keys.has(key)) refs.delete(key);
  }, [nodes, refs]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    keys.handle(e, nodes, { focus: focusRow, toggle: onToggle, show: onShow, open: onOpen });
  };

  const rowProps = (key: string): RovingRow => ({
    ref: rowRef(key),
    'data-key': key,
    tabIndex: key === tabStop ? 0 : -1,
    onFocus: (e) => e.target === e.currentTarget && setFocusKey(key),
  });

  return {
    tabStop,
    focusRow,
    scrollTo,
    rowRef,
    rowProps,
    listRef,
    focused: setFocusKey,
    onKeyDown,
  };
}

/** What a roving list's row element spreads: its ref, key, place in the Tab order, and its focus. */
export interface RovingRow {
  ref: React.RefCallback<HTMLElement>;
  'data-key': string;
  tabIndex: 0 | -1;
  onFocus: (e: React.FocusEvent<HTMLElement>) => void;
}
