import * as React from 'react';

export interface Presence {
  /** Opens at once; closed, unmounts `ms` later unless it opens again. */
  set: (open: boolean) => void;
  /** Clears a pending unmount. */
  dispose: () => void;
}

/**
 * Whether something that fades out is still mounted, reported through
 * `onMounted`: on as it opens, off `ms` after it closes, so its exit can
 * run. Starts unmounted. No React.
 */
export function createPresence(ms: number, onMounted: (mounted: boolean) => void): Presence {
  let mounted = false;
  let pending: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (pending === null) return;
    clearTimeout(pending);
    pending = null;
  };
  return {
    set(open) {
      if (open) {
        cancel();
        if (!mounted) onMounted((mounted = true));
        return;
      }
      if (!mounted || pending !== null) return;
      pending = setTimeout(() => {
        pending = null;
        onMounted((mounted = false));
      }, ms);
    },
    dispose: cancel,
  };
}

/**
 * Whether to keep rendering something that is `open`, or was until `ms`
 * ago: true as soon as it opens, false once its exit has run.
 */
export function usePresence(open: boolean, ms: number): boolean {
  const [mounted, setMounted] = React.useState(open);
  const [presence] = React.useState(() => createPresence(ms, setMounted));
  React.useEffect(() => presence.set(open), [presence, open]);
  React.useEffect(() => () => presence.dispose(), [presence]);
  return open || mounted;
}
