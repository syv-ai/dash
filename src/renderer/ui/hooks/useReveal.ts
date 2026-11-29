import * as React from 'react';

/** A row to bring into view (`useReveal`'s request). */
export interface Reveal<R> {
  /** The row: the first that matches, as soon as one does (it may wait on a
   *  branch that opens with it, or a folder still being read). */
  at: (row: R) => boolean;
  /** Focus it too; otherwise focus stays where it is. */
  focus?: boolean;
  /** It was brought into view. */
  onDone?: () => void;
}

/** The request still waiting for its row: `reveal`, unless it is the one
 *  already revealed. Nothing latches: a null or new request cancels. */
export const pendingReveal = <R>(
  reveal: Reveal<R> | null,
  revealed: Reveal<R> | null,
): Reveal<R> | null => (reveal && reveal !== revealed ? reveal : null);

/**
 * A windowed list's way to its rows (D103, D107): `focusRow` scrolls to a
 * row and focuses it, at once if it is rendered, else as it renders (it may
 * be out of the window); `reveal` waits until its row is among `rows`, then
 * does the same (or only scrolls), once per request. `rowRef(key)` is each
 * row's element ref; `onFocusKey` hears the row `focusRow` moves to, at once.
 */
export function useReveal<R>({
  rows,
  keys,
  reveal,
  scrollToIndex,
  onFocusKey,
}: {
  rows: readonly R[];
  /** Each row's key, in `rows`' order. */
  keys: readonly string[];
  reveal: Reveal<R> | null;
  scrollToIndex: (index: number) => void;
  onFocusKey: (key: string) => void;
}) {
  const elements = React.useRef(new Map<string, HTMLElement>());
  /** A row to focus as it renders. */
  const pendingFocus = React.useRef<string | null>(null);
  const revealed = React.useRef<Reveal<R> | null>(null);
  const pending = pendingReveal(reveal, revealed.current);

  const focusRow = (index: number) => {
    const key = keys[index]!;
    onFocusKey(key);
    scrollToIndex(index);
    const el = elements.current.get(key);
    pendingFocus.current = el ? null : key;
    el?.focus();
  };

  // The request waits on its row: every render looks again until it is
  // there, and a null or new request cancels the one before.
  React.useEffect(() => {
    const index = pending ? rows.findIndex(pending.at) : -1;
    if (!pending || index < 0) return;
    revealed.current = pending;
    if (pending.focus) focusRow(index);
    else scrollToIndex(index);
    pending.onDone?.();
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

  return { focusRow, rowRef };
}
