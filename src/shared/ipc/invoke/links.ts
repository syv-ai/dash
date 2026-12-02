import type { LinkOutcome } from '../../links';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** Links leaving Dash: main classifies each itself and is the only one to reach the OS, so the renderer can't change what opens. */
export interface LinksInvoke {
  /**
   * `taskId` names the task whose worktree a file link may open in; main reads its path. `text` is
   * what the link showed, which main asks about when it names another target: only main knows when it would open without asking.
   */
  'links:open': Invoke<
    'linksOpen',
    [args: { url: string; taskId?: string; text?: string }],
    IpcResponse<LinkOutcome>
  >;
  /** Runs what a `confirm` outcome asked about, once, if the link still leads there. */
  'links:confirm': Invoke<'linksConfirm', [args: { ticket: string }], IpcResponse<LinkOutcome>>;
}
