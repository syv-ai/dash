import * as React from 'react';
import { useLatest } from './useLatest';

/**
 * What `useDomEvent`'s effect does for one target: listens for `type`,
 * calling whatever `current()` returns at the time of each event, and
 * returns the unsubscribe; nothing for no target. A new target, type or
 * option runs the effect again: off the old target, on the new one.
 */
export function listen<E extends Event>(
  target: EventTarget | null,
  type: string,
  current: () => (e: E) => void,
  options: AddEventListenerOptions,
): (() => void) | undefined {
  if (!target) return undefined;
  const listener = (e: Event) => current()(e as E);
  target.addEventListener(type, listener, options);
  return () => target.removeEventListener(type, listener, options);
}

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
  React.useEffect(
    () => listen(target, type, () => latest.current, { capture, passive, once }),
    [target, type, capture, passive, once, latest],
  );
}
