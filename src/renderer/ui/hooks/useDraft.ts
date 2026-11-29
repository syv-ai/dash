import * as React from 'react';
import { replaceEqualDeep } from '@renderer/lib';

/**
 * A draft of a saved value: a field edits it freely, and whenever the saved
 * value changes (its own save, or a change made elsewhere) the draft becomes
 * the saved value again. Adjusted while rendering, so no frame shows the old
 * draft beside the new value. `toDraft` turns the saved value into the
 * draft's form (a number into the text being typed).
 *
 * "Changes" is structural: an equal value in a new object (a task read
 * again, a literal built in render) keeps the draft.
 */
export function useDraft<T>(saved: T): [T, React.Dispatch<React.SetStateAction<T>>];
export function useDraft<S, D>(
  saved: S,
  toDraft: (saved: S) => D,
): [D, React.Dispatch<React.SetStateAction<D>>];
export function useDraft<S, D>(
  saved: S,
  toDraft: (saved: S) => D = (s) => s as unknown as D,
): [D, React.Dispatch<React.SetStateAction<D>>] {
  const [draft, setDraft] = React.useState(() => toDraft(saved));
  const [from, setFrom] = React.useState(() => saved);
  if (replaceEqualDeep(from, saved) !== from) {
    setFrom(() => saved);
    const next = toDraft(saved);
    setDraft(() => next);
    return [next, setDraft];
  }
  return [draft, setDraft];
}
