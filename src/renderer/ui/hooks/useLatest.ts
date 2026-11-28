import * as React from 'react';

/**
 * A ref that always holds the latest `value`: a listener or observer reads
 * it through `.current`, so it sees the newest closure without
 * re-subscribing. It is set in an insertion effect, which runs before the
 * commit attaches refs, so a ref callback's first call already sees it.
 */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = React.useRef(value);
  // Not useEffectEvent: its function may only be called from an effect, and
  // this ref is read in ref callbacks and DOM listeners as well.
  React.useInsertionEffect(() => {
    ref.current = value;
  });
  return ref;
}
