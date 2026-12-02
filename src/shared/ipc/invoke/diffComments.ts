import type { DiffComment, DiffCommentInput, DiffCommentMove } from '../../diffComments';
import type { IpcFailure, IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** A task's review comments attached to diffs. */
export interface DiffCommentsInvoke {
  'diffComments:list': Invoke<
    'diffCommentsList',
    [args: { taskId: string }],
    IpcResponse<DiffComment[]>
  >;
  'diffComments:upsert': Invoke<
    'diffCommentsUpsert',
    [c: DiffCommentInput],
    IpcResponse<DiffComment, IpcFailure<'CONFLICT', DiffComment | undefined>>
  >;
  /** The moves a saved file made of one task's comments, in one write;
   *  answers with the moved comments that still exist, as main has them now. */
  'diffComments:move': Invoke<
    'diffCommentsMove',
    [args: { taskId: string; moves: DiffCommentMove[] }],
    IpcResponse<DiffComment[]>
  >;
  'diffComments:delete': Invoke<'diffCommentsDelete', [args: { id: string }], IpcResponse<void>>;
  'diffComments:pruneForTask': Invoke<
    'diffCommentsPruneForTask',
    [args: { taskId: string; existingFilePaths: string[] }],
    IpcResponse<{ deleted: number }>
  >;
}
