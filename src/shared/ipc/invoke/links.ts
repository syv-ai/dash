import type { LinkOutcome } from '../../links';
import type { IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** Links leaving Dash: main classifies each itself and is the only one to reach the OS (D167). */
export interface LinksInvoke {
  /**
   * `taskId` names the task whose worktree a file link may open in; main reads its path. `text` is
   * what the link showed, which main asks about when it names another target (D184).
   */
  'links:open': Direct<
    'linksOpen',
    [args: { url: string; taskId?: string; text?: string }],
    IpcResponse<LinkOutcome>
  >;
  /** Runs what a `confirm` outcome asked about, once, if the link still leads there. */
  'links:confirm': Direct<'linksConfirm', [args: { ticket: string }], IpcResponse<LinkOutcome>>;
}
