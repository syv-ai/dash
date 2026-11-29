import { anyDirty, subscribeDirty, workingPathIn } from '@renderer/features/editor/browser';
import type { StoreModule } from '@renderer/platform';
import { installLiveCheckout } from './liveCheckout';

/**
 * The review checkout's boot module: the active task's review-mode right
 * side, kept derived (`installLiveCheckout`), its unsaved edits read from
 * the editor's models. Browser-only (it reaches Monaco), so it boots from
 * `browser.ts`.
 */
export const reviewCheckoutModule: StoreModule = {
  name: 'reviewCheckout',
  after: ['projects', 'git', 'review'],
  init({ add }) {
    add(installLiveCheckout({ any: anyDirty, pathIn: workingPathIn, subscribe: subscribeDirty }));
  },
};
