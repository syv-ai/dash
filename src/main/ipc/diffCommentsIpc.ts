import { IpcError } from './validate';
import { diffCommentMoveSchema, diffCommentsContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import {
  DraftConflictError,
  diffCommentsRepo,
  type DiffCommentsRepo,
} from '@main/services/comments';
import type { DiffComment, DiffCommentMove } from '@shared/diffComments';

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
  implement(diffCommentsContract, {
    'diffComments:list': (_e, args) => diffCommentsRepo().listByTask(args.taskId),

    'diffComments:upsert': (_e, c) => {
      try {
        return diffCommentsRepo().upsertFromUser(c);
      } catch (err) {
        // The agent changed or deleted it since the person started editing: say
        // so, with the row as it is now, rather than overwrite it.
        if (err instanceof DraftConflictError) {
          throw new IpcError(err.message, 'CONFLICT', { data: err.current });
        }
        throw err;
      }
    },

    'diffComments:move': (_e, { taskId, moves }) => moveEach(diffCommentsRepo(), taskId, moves),
    'diffComments:delete': (_e, args) => diffCommentsRepo().delete(args.id),
    'diffComments:pruneForTask': (_e, args) => ({
      deleted: diffCommentsRepo().prune(args.taskId, new Set(args.existingFilePaths)),
    }),
  });
}
