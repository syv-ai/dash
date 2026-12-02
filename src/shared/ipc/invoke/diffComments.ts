import type {
  DiffComment,
  DiffCommentInput,
  DiffCommentMove,
  IpcFailure,
  IpcResponse,
} from '../../types';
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
    IpcResponse<DiffComment, IpcFailure<'CONFLICT', DiffComment | undefined>>
  >;
  /** The moves a saved file made of one task's comments, in one write;
   *  answers with the moved comments that still exist, as main has them now. */
  'diffComments:move': Direct<
    'diffCommentsMove',
    [args: { taskId: string; moves: DiffCommentMove[] }],
    IpcResponse<DiffComment[]>
  >;
  'diffComments:delete': Direct<'diffCommentsDelete', [args: { id: string }], IpcResponse<void>>;
  'diffComments:pruneForTask': Direct<
    'diffCommentsPruneForTask',
    [args: { taskId: string; existingFilePaths: string[] }],
    IpcResponse<{ deleted: number }>
  >;
}
