import * as React from 'react';
import { replaceEqualDeep } from '@renderer/lib';

/** A draft and the saved value it was last reset from. */
export interface Draft<S, D> {
  draft: D;
  from: S;
}

/**
 * `state` as of `saved`: the same object while `saved` is structurally the one
 * it was reset from, else a fresh draft of `saved`.
 * @internal Test seam: draft.test.ts checks the rule without React.
 */
export function followSaved<S, D>(
  state: Draft<S, D>,
  saved: S,
  toDraft: (saved: S) => D,
): Draft<S, D> {
  return replaceEqualDeep(state.from, saved) === state.from
    ? state
    : { draft: toDraft(saved), from: saved };
}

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
  const [state, setState] = React.useState<Draft<S, D>>(() => ({
    draft: toDraft(saved),
    from: saved,
  }));
  const setDraft = React.useCallback<React.Dispatch<React.SetStateAction<D>>>(
    (action) =>
      setState((s) => ({
        ...s,
        draft: typeof action === 'function' ? (action as (prev: D) => D)(s.draft) : action,
      })),
    [],
  );
  const next = followSaved(state, saved, toDraft);
  if (next !== state) setState(next);
  return [next.draft, setDraft];
}
