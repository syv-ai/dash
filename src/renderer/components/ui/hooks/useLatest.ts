import * as React from 'react';

/**
 * A ref that always holds the latest `value`: a listener or observer reads
 * it through `.current`, so it sees the newest closure without
 * re-subscribing. It is set after each commit, before any event or observer
 * that commit could trigger.
 */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = React.useRef(value);
  React.useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
