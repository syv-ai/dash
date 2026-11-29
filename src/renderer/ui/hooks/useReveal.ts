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
 * row and focuses it once it renders (it may be out of the window); `reveal`
 * waits until its row is among `rows`, then does the same (or only scrolls),
 * once per request. `rowRef(key)` is each row's element ref; `onFocusKey`
 * hears the row `focusRow` moves to, at once.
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
  /** A row to focus once it renders. */
  const pendingFocus = React.useRef<string | null>(null);
  const revealed = React.useRef<Reveal<R> | null>(null);
  const pending = pendingReveal(reveal, revealed.current);

  const focusRow = (index: number) => {
    const key = keys[index]!;
    onFocusKey(key);
    pendingFocus.current = key;
    scrollToIndex(index);
  };

  React.useEffect(() => {
    const index = pending ? rows.findIndex(pending.at) : -1;
    if (pending && index >= 0) {
      revealed.current = pending;
      if (pending.focus) focusRow(index);
      else scrollToIndex(index);
      pending.onDone?.();
    }
    const key = pendingFocus.current;
    const el = key && elements.current.get(key);
    if (!el) return;
    pendingFocus.current = null;
    el.focus();
  });

  const rowRef = (key: string) => (el: HTMLElement | null) => {
    if (el) elements.current.set(key, el);
    else elements.current.delete(key);
  };

  return { focusRow, rowRef };
}
