import type { DiffComment, DiffCommentInput, IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** A task's review comments attached to diffs. */
export interface DiffCommentsInvoke {
  'diffComments:list': Direct<
    'diffCommentsList',
    [args: { taskId: string }],
    IpcResponse<DiffComment[]>
  >;
  'diffComments:upsert': Direct<
    'diffCommentsUpsert',
    [c: DiffCommentInput],
    IpcResponse<DiffComment>
  >;
  'diffComments:delete': Direct<'diffCommentsDelete', [args: { id: string }], IpcResponse<void>>;
  'diffComments:pruneForTask': Direct<
    'diffCommentsPruneForTask',
    [args: { taskId: string; existingFilePaths: string[] }],
    IpcResponse<{ deleted: number }>
  >;
}
