import type { PrInvoke } from './invoke/pr';
import type { PrReviewInvoke } from './invoke/prReview';

/**
 * Every channel the renderer invokes and awaits that is not yet in the
 * contract (`./contracts`), one interface per handler module
 * (`main/ipc/<domain>Ipc.ts`). Main registers each with `handle` (`main/ipc/handle.ts`), the preload exposes each as its `method`, and
 * `InvokeBridge` (`./bridge`) derives `window.electronAPI` from it.
 */
export interface InvokeMap extends PrInvoke, PrReviewInvoke {}

export type InvokeChannel = keyof InvokeMap;
