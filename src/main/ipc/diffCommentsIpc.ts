import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { diffCommentInputSchema, diffCommentMovesSchema } from './schemas';
import { DraftConflictError, diffCommentsRepo } from '@main/services/comments';
import type { DiffComment, IpcResponse } from '@shared/types';

export function registerDiffCommentsIpc(): void {
  handle('diffComments:list', [z.looseObject({ taskId: z.string() })], (_e, args) => {
    return { success: true, data: diffCommentsRepo().listByTask(args.taskId) };
  });

  handle('diffComments:upsert', [diffCommentInputSchema], (_e, c): IpcResponse<DiffComment> => {
    try {
      return { success: true, data: diffCommentsRepo().upsertFromUser(c) };
    } catch (err) {
      // The agent changed or deleted it since the person started editing: say
      // so, with the row as it is now, rather than overwrite it.
      if (err instanceof DraftConflictError) {
        return { success: false, error: err.message, code: 'CONFLICT', data: err.current };
      }
      return errorResponse(err);
    }
  });

  handle('diffComments:move', [diffCommentMovesSchema], (_e, { taskId, moves }) => {
    return { success: true, data: diffCommentsRepo().moveWithFile(taskId, moves) };
  });

  handle('diffComments:delete', [z.looseObject({ id: z.string() })], (_e, args) => {
    diffCommentsRepo().delete(args.id);
    return { success: true };
  });

  handle(
    'diffComments:pruneForTask',
    [z.looseObject({ taskId: z.string(), existingFilePaths: z.array(z.string()) })],
    (_e, args) => {
      const deleted = diffCommentsRepo().prune(args.taskId, new Set(args.existingFilePaths));
      return { success: true, data: { deleted } };
    },
  );
}
