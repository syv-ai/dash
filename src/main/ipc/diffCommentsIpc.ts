import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { diffCommentInputSchema, diffCommentMoveSchema, diffCommentMovesSchema } from './schemas';
import {
  DraftConflictError,
  diffCommentsRepo,
  type DiffCommentsRepo,
} from '@main/services/comments';
import type { DiffComment, DiffCommentMove, IpcResponse } from '@shared/types';

/**
 * `taskId`'s moves, each checked on its own (`diffCommentMoveSchema`): one
 * that is not a move (lines no file has) is skipped and the rest are made,
 * rather than the whole write refused. A skipped one's row is answered where
 * it is, as for a move main refuses (`moveWithFile`).
 */
export function moveEach(
  repo: Pick<DiffCommentsRepo, 'moveWithFile' | 'get'>,
  taskId: string,
  moves: readonly DiffCommentMove[],
): DiffComment[] {
  const valid: DiffCommentMove[] = [];
  const skipped = new Set<string>();
  for (const move of moves) {
    const parsed = diffCommentMoveSchema.safeParse(move);
    if (parsed.success) valid.push(parsed.data);
    else skipped.add(move.id);
  }
  const moved = repo.moveWithFile(taskId, valid);
  const answered = new Set(moved.map((row) => row.id));
  const left = [...skipped].flatMap((id) => {
    const row = answered.has(id) ? undefined : repo.get(id);
    return row?.taskId === taskId ? [row] : [];
  });
  return [...moved, ...left];
}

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
    return { success: true, data: moveEach(diffCommentsRepo(), taskId, moves) };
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
