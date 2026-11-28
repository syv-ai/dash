import * as React from 'react';
import { useLatest } from './useLatest';

/**
 * Listens for `type` on `target` while it is set; null listens to nothing,
 * so a listener that is only wanted sometimes passes `cond ? window : null`.
 * `handler` is always the latest closure: a new one does not re-subscribe;
 * a new target, type or option does.
 */
export function useDomEvent<K extends keyof WindowEventMap>(
  target: Window | Document | HTMLElement | null,
  type: K,
  handler: (e: WindowEventMap[K]) => void,
  opts?: AddEventListenerOptions,
): void {
  const latest = useLatest(handler);
  const capture = opts?.capture;
  const passive = opts?.passive;
  const once = opts?.once;
  React.useEffect(() => {
    if (!target) return;
    const listener = (e: Event) => latest.current(e as WindowEventMap[K]);
    const options: AddEventListenerOptions = { capture, passive, once };
    target.addEventListener(type, listener, options);
    return () => target.removeEventListener(type, listener, options);
  }, [target, type, capture, passive, once, latest]);
}
