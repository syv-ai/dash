import { useEffect, type RefObject } from 'react';

/**
 * Gives `area` the keyboard as it opens, where that is still in `[data-pane]`
 * around it: on what opened it, or on nothing since that went. `focus` says what
 * in the area takes it. `isOn` false leaves the keyboard where it is.
 */
export function useOpenedFocus<T extends HTMLElement>(
  area: RefObject<T | null>,
  isOn: boolean,
  focus: (area: T) => void,
) {
  useEffect(() => {
    const at = document.activeElement;
    const opened = area.current;
    if (!isOn || !opened || opened.contains(at)) return;
    if (at === document.body || opened.closest('[data-pane]')?.contains(at)) focus(opened);
    // As it opens only; `focus` may be new at each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
