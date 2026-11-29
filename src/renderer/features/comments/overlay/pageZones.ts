import { observeSize } from '@renderer/ui';
import type { ZoneDeps } from './viewzones';

/** The view zones' page: element sizes through the app's one observer. */
export const pageZones: ZoneDeps = {
  observe: (el, onHeight) => observeSize(el, ({ height }) => onHeight(height)),
  spacer: () => {
    const node = document.createElement('div');
    node.style.pointerEvents = 'none';
    return node;
  },
};
