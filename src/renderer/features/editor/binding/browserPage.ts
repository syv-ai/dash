import { observeSize } from '@renderer/ui/hooks';
import type { Page } from './trackedZones';

/** The page the app runs in: element sizes through its one observer, the
 *  pointer from its window. */
export const browserPage: Page = {
  observe: (el, onHeight) => observeSize(el, ({ height }) => onHeight(height)),
  spacer: () => {
    const node = document.createElement('div');
    node.style.pointerEvents = 'none';
    return node;
  },
  onPointer(event, listener) {
    window.addEventListener(event, listener);
    return () => window.removeEventListener(event, listener);
  },
};
