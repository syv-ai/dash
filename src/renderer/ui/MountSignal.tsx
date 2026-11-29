import { useEffect } from 'react';

/**
 * Tells `onMount` once it has committed (true), and when it goes (false).
 * Placed inside a Suspense boundary beside a lazy component, it says when
 * that boundary's content has mounted: a suspended boundary commits none of
 * its children. Called after the commit, not during it, so `onMount` may
 * start a motion that flushes React.
 */
export function MountSignal({ onMount }: { onMount?: (mounted: boolean) => void }) {
  useEffect(() => {
    onMount?.(true);
    return () => onMount?.(false);
  }, [onMount]);
  return null;
}
