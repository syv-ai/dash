import type { AdoInvoke } from './invoke/ado';
import type { DiffCommentsInvoke } from './invoke/diffComments';
import type { EditorInvoke } from './invoke/editor';
import type { GitInvoke } from './invoke/git';
import type { PrInvoke } from './invoke/pr';
import type { PrReviewInvoke } from './invoke/prReview';
import type { ProjectInvoke } from './invoke/project';
import type { PtyInvoke } from './invoke/pty';
import type { TaskInvoke } from './invoke/task';

/**
 * Every channel the renderer invokes and awaits that is not yet in the
 * contract (`./contracts`), one interface per handler module
 * (`main/ipc/<domain>Ipc.ts`). Main registers each with `handle` (`main/ipc/handle.ts`), the preload exposes each as its `method`, and
 * `InvokeBridge` (`./bridge`) derives `window.electronAPI` from it.
 */
export interface InvokeMap
  extends
    AdoInvoke,
    DiffCommentsInvoke,
    EditorInvoke,
    GitInvoke,
    PrInvoke,
    PrReviewInvoke,
    ProjectInvoke,
    PtyInvoke,
    TaskInvoke {}

export type InvokeChannel = keyof InvokeMap;
