import { useState } from 'react';
import type { LoadState } from './useFileLoad';

interface Faded {
  /** The file the last fade was for; null after a state that unmounts the
   *  code (nothing selected, an error), so the next file fades again. */
  path: string | null;
  /** The load it faded in on. */
  loadId: number | null;
}

/**
 * The load a newly shown file fades in on: the first load of each file
 * switched to, once its content has landed (not on the click), so the fade
 * coincides with the swap rather than fading the old content in. A reload of
 * the same file keeps it. Null before the first. Derived while rendering.
 */
export function useFileFade(state: LoadState): number | null {
  const [faded, setFaded] = useState<Faded>({ path: null, loadId: null });
  let next = faded;
  if (state.kind === 'loaded' && state.filePath !== faded.path) {
    next = { path: state.filePath, loadId: state.loadId };
  } else if ((state.kind === 'empty' || state.kind === 'error') && faded.path !== null) {
    next = { path: null, loadId: faded.loadId };
  }
  if (next !== faded) setFaded(next);
  return next.loadId;
}
