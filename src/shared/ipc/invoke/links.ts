import type { LinkOutcome } from '../../links';
import type { IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** Links leaving Dash: main classifies each itself and is the only one to reach the OS (D167). */
export interface LinksInvoke {
  /** `taskId` names the task whose worktree a file link may open in; main reads its path. */
  'links:open': Direct<
    'linksOpen',
    [args: { url: string; taskId?: string }],
    IpcResponse<LinkOutcome>
  >;
  /** Runs what a `confirm` outcome asked about, once, if the link still leads there. */
  'links:confirm': Direct<'linksConfirm', [args: { ticket: string }], IpcResponse<LinkOutcome>>;
}
