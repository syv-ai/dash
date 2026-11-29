import { anyDirty, subscribeDirty, workingPathIn } from '@renderer/features/editor/browser';
import type { StoreModule } from '@renderer/platform';
import { installLiveCheckout } from './liveCheckout';

/** The review checkout's boot module (`installLiveCheckout`). Browser-only (it reads
 *  Monaco's models for unsaved edits), so it boots from `browser.ts`. */
export const reviewCheckoutModule: StoreModule = {
  name: 'reviewCheckout',
  after: ['projects', 'git', 'review'],
  init({ add }) {
    add(installLiveCheckout({ any: anyDirty, pathIn: workingPathIn, subscribe: subscribeDirty }));
  },
};
