import { z } from 'zod';
import type { DiffComment } from '../../diffComments';
import type { IpcFailure } from '../../ipcResponse';
import { invoke, returns, type DomainContract } from './define';
import { diffCommentInputSchema, diffCommentMovesSchema } from './schemas';

const taskId = z.string();

/** A task's review comments attached to diffs. */
export const diffCommentsContract = {
  'diffComments:list': invoke([z.object({ taskId })], returns<DiffComment[]>()),
  /** CONFLICT, with the row as it is now: the agent changed or deleted it since the person started editing. */
  'diffComments:upsert': invoke(
    [diffCommentInputSchema],
    returns<DiffComment, IpcFailure<'CONFLICT', DiffComment | undefined>>(),
  ),
  /** The moves a saved file made of one task's comments, in one write;
   *  answers with the moved comments that still exist, as main has them now. */
  'diffComments:move': invoke([diffCommentMovesSchema], returns<DiffComment[]>()),
  'diffComments:delete': invoke([z.object({ id: z.string() })]),
  'diffComments:pruneForTask': invoke(
    [z.object({ taskId, existingFilePaths: z.array(z.string()) })],
    returns<{ deleted: number }>(),
  ),
} satisfies DomainContract<'diffComments'>;
