import * as React from 'react';

/** A row to bring into view (`useReveal`'s request). */
export interface Reveal<R> {
  /** The row: the first that matches, as soon as one does (it may wait on a
   *  branch that opens with it, or a folder still being read). */
  at: (row: R) => boolean;
  /** Focus it too; otherwise focus stays where it is. */
  focus?: boolean;
  onDone?: () => void;
}

/** The request still waiting for its row: `reveal`, unless it is the one
 *  already revealed. Nothing latches: a null or new request cancels. */
export const pendingReveal = <R>(
  reveal: Reveal<R> | null,
  revealed: Reveal<R> | null,
): Reveal<R> | null => (reveal && reveal !== revealed ? reveal : null);

/**
 * A request to bring a row into view (D103, D107): it waits until its row is
 * among `rows`, then focuses it or only scrolls to it, once per request,
 * through the list's own roving focus (`useRovingList`'s `focusRow` and
 * `scrollTo`), so a row is reached one way.
 */
export function useReveal<R>({
  rows,
  reveal,
  list,
}: {
  rows: readonly R[];
  reveal: Reveal<R> | null;
  list: { focusRow: (index: number) => void; scrollTo: (index: number) => void };
}) {
  const revealed = React.useRef<Reveal<R> | null>(null);
  const pending = pendingReveal(reveal, revealed.current);

  // The request waits on its row: every render looks again until it is
  // there, and a null or new request cancels the one before.
  React.useEffect(() => {
    const index = pending ? rows.findIndex(pending.at) : -1;
    if (!pending || index < 0) return;
    revealed.current = pending;
    if (pending.focus) list.focusRow(index);
    else list.scrollTo(index);
    pending.onDone?.();
  });
}
