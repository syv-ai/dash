import type { Database, Statement } from 'better-sqlite3';
import { databaseService } from '@main/db';
import { isPrScope, prScope } from '@shared/prScope';
import {
  FILE_LINE,
  isOnLines,
  isPrunable,
  isReplyDraft,
  isSubmittable,
  kindFor,
  sameLines,
} from '@shared/diffComments';
import type {
  DiffComment,
  DiffCommentAnchor,
  DiffCommentInput,
  DiffCommentKind,
  DiffCommentMove,
} from '@shared/diffComments';
import type { PrProvider } from '@shared/pr';
import { ExpectedError } from '@shared/caught';

interface DiffCommentRow {
  id: string;
  task_id: string;
  file_path: string;
  start_line: number;
  end_line: number;
  text: string;
  sent: number;
  view_scope: string;
  side: string;
  reply_to: string | null;
  commit_sha: string | null;
  author: string;
  kind: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

// A comment on the file as a whole is stored on line 0 (`FILE_LINE`, so
// `ORDER BY start_line` lists it first) rather than with null lines: the
// columns are NOT NULL, and dropping that takes SQLite a table rebuild. An
// older build reads such a row without crashing, as a comment on line 1; it
// can't write or post it.
const anchorFromRow = (r: DiffCommentRow): DiffCommentAnchor =>
  r.start_line < 1
    ? { startLine: null, endLine: null }
    : { startLine: r.start_line, endLine: r.end_line };

const anchorToRow = (a: DiffCommentAnchor) => ({
  startLine: a.startLine ?? FILE_LINE,
  endLine: a.endLine ?? FILE_LINE,
});

function rowToComment(r: DiffCommentRow): DiffComment {
  return {
    id: r.id,
    taskId: r.task_id,
    filePath: r.file_path,
    ...anchorFromRow(r),
    text: r.text,
    sent: r.sent === 1,
    viewScope: r.view_scope,
    side: r.side === 'LEFT' ? 'LEFT' : 'RIGHT',
    replyTo: r.reply_to,
    commit: r.commit_sha,
    author: r.author === 'agent' ? 'agent' : 'user',
    kind: r.kind === 'comment' ? 'comment' : 'note',
    revision: r.revision,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Ids of the rows `isPrunable` deletes. Pure, so it's testable without SQLite. */
export function computeOrphans(
  rows: ReadonlyArray<{ id: string; file_path: string; view_scope: string }>,
  existing: ReadonlySet<string>,
): string[] {
  return rows
    .filter((r) => isPrunable({ viewScope: r.view_scope, filePath: r.file_path }, existing))
    .map((r) => r.id);
}

const COLS =
  'id, task_id, file_path, start_line, end_line, text, sent, view_scope, side, reply_to, commit_sha, author, kind, revision, created_at, updated_at';

/** A draft an agent writes through the control API. */
export type AgentDraft = AgentDraftBase & DiffCommentAnchor;

interface AgentDraftBase {
  id: string;
  taskId: string;
  filePath: string;
  text: string;
  viewScope: string;
  replyTo: string | null;
  commit: string | null;
  kind: DiffCommentKind;
}

/** A conditional write found the row changed, or gone, since the revision it named. */
export class DraftConflictError extends ExpectedError {
  constructor(readonly current: DiffComment | undefined) {
    super(current ? 'the draft changed since it was read' : 'the draft was deleted');
    this.name = 'DraftConflictError';
  }
}

export interface DiffCommentsRepo {
  listByTask(taskId: string): DiffComment[];
  /** The task's notes and comments in one view scope. */
  listByScope(taskId: string, viewScope: string): DiffComment[];
  get(id: string): DiffComment | undefined;
  /** A write from the diff editor. New rows are the user's; an existing row
   *  becomes the user's only when its text changes (the sent flag and the
   *  kind keep an agent's draft the agent's), and keeps its lines: only
   *  `moveWithFile` moves it, and an agent its own PR drafts. With `ifUnchangedSince`, throws a
   *  DraftConflictError unless the row is still at that revision. With
   *  `afterRevision`, it is written past that revision: a deleted row put
   *  back keeps counting from where it was. */
  upsertFromUser(input: DiffCommentInput): DiffComment;
  /**
   * `taskId`'s comments that a saved file's edits moved, in one transaction
   * on save (a write per keystroke lost or misplaced them): each goes to its
   * new lines, or is deleted with the lines it was on. A move is not a change
   * of the draft: its revision stays, so it never refuses the next write of
   * it. Only the editor moves a working file's comments (agents never write
   * them); as an invariant, one that is not at `from` is left where it is,
   * and a PR's draft is never moved or deleted by an edit: its lines are the
   * PR's. Another task's row is not touched. Returns the task's ones that
   * still exist, as they are now.
   */
  moveWithFile(taskId: string, moves: readonly DiffCommentMove[]): DiffComment[];
  /** A draft written, edited or moved by an agent. Rewriting the person's text
   *  makes it the agent's; moving it or changing its kind doesn't. */
  upsertFromAgent(draft: AgentDraft): DiffComment;
  delete(id: string): void;
  deleteByIds(ids: readonly string[]): void;
  /** The task's comments (not notes) for a PR, split into line comments and replies. */
  listPrDrafts(
    taskId: string,
    provider: PrProvider,
    number: number,
  ): { comments: DiffComment[]; replies: DiffComment[] };
  /** Hard-delete the task's comments on files that no longer exist (not PR drafts). */
  prune(taskId: string, existingFilePaths: ReadonlySet<string>): number;
}

/** The one owner of `diff_editor_comments` SQL. Statements are prepared once:
 *  better-sqlite3 caches query plans on them. A row's `revision` is its
 *  version, not a timestamp (one can repeat within a millisecond): 1 when
 *  written (or one past the revision a deleted row of its id reached, when
 *  the person puts it back), one more with every write of the draft from the
 *  editor or an agent; `updated_at` is only when. */
export function createDiffCommentsRepo(db: Database): DiffCommentsRepo {
  const s: Record<string, Statement> = {
    listByTask: db.prepare(
      `SELECT ${COLS} FROM diff_editor_comments WHERE task_id = ? ORDER BY file_path, start_line`,
    ),
    listByScope: db.prepare(
      `SELECT ${COLS} FROM diff_editor_comments
        WHERE task_id = ? AND view_scope = ? ORDER BY file_path, start_line`,
    ),
    get: db.prepare(`SELECT ${COLS} FROM diff_editor_comments WHERE id = ?`),
    upsertFromUser: db.prepare(
      `INSERT INTO diff_editor_comments (${COLS})
        VALUES (@id, @taskId, @filePath, @startLine, @endLine, @text, @sent, @viewScope,
                @side, @replyTo, @commit, 'user', COALESCE(@kind, 'note'),
                COALESCE(@afterRevision, 0) + 1, @now, @now)
        ON CONFLICT(id) DO UPDATE SET
          file_path  = excluded.file_path,
          commit_sha = COALESCE(@commit, diff_editor_comments.commit_sha),
          text       = excluded.text,
          sent       = excluded.sent,
          view_scope = excluded.view_scope,
          kind       = COALESCE(@kind, diff_editor_comments.kind),
          author     = CASE WHEN diff_editor_comments.text = excluded.text
                            THEN diff_editor_comments.author ELSE 'user' END,
          revision   = MAX(diff_editor_comments.revision, COALESCE(@afterRevision, 0)) + 1,
          updated_at = excluded.updated_at`,
    ),
    upsertFromAgent: db.prepare(
      `INSERT INTO diff_editor_comments (${COLS})
        VALUES (@id, @taskId, @filePath, @startLine, @endLine, @text, 0, @viewScope,
                'RIGHT', @replyTo, @commit, 'agent', @kind, 1, @now, @now)
        ON CONFLICT(id) DO UPDATE SET
          file_path  = excluded.file_path,
          view_scope = excluded.view_scope,
          commit_sha = excluded.commit_sha,
          start_line = excluded.start_line,
          kind       = excluded.kind,
          author     = CASE WHEN diff_editor_comments.text = excluded.text
                            THEN diff_editor_comments.author ELSE 'agent' END,
          end_line   = excluded.end_line,
          text       = excluded.text,
          revision   = diff_editor_comments.revision + 1,
          updated_at = excluded.updated_at`,
    ),
    move: db.prepare(
      `UPDATE diff_editor_comments SET start_line = @startLine, end_line = @endLine WHERE id = @id`,
    ),
    delete: db.prepare(`DELETE FROM diff_editor_comments WHERE id = ?`),
    pathsByTask: db.prepare(
      `SELECT id, file_path, view_scope FROM diff_editor_comments WHERE task_id = ?`,
    ),
  };
  const get = (id: string) => {
    const row = s.get!.get(id) as DiffCommentRow | undefined;
    return row ? rowToComment(row) : undefined;
  };
  const mustGet = (id: string) => {
    const c = get(id);
    if (!c) throw new Error('row missing after upsert');
    return c;
  };
  const deleteByIds = db.transaction((ids: readonly string[]) => {
    for (const id of ids) s.delete!.run(id);
  });

  const moveWithFile = db.transaction((taskId: string, moves: readonly DiffCommentMove[]) =>
    moves.flatMap(({ id, from, to }) => {
      const row = get(id);
      if (!row || row.taskId !== taskId) return [];
      if (!isOnLines(row) || !sameLines(row, from) || isPrScope(row.viewScope)) return [row];
      if (!to) {
        s.delete!.run(id);
        return [];
      }
      s.move!.run({ id, ...to });
      return [{ ...row, ...to }];
    }),
  );

  return {
    listByTask: (taskId) => (s.listByTask!.all(taskId) as DiffCommentRow[]).map(rowToComment),
    listByScope: (taskId, viewScope) =>
      (s.listByScope!.all(taskId, viewScope) as DiffCommentRow[]).map(rowToComment),
    get,
    upsertFromUser({ ifUnchangedSince, afterRevision, ...input }) {
      // Checked and written in one synchronous step: nothing else writes between.
      if (ifUnchangedSince !== undefined) {
        const current = get(input.id);
        if (current?.revision !== ifUnchangedSince) throw new DraftConflictError(current);
      }
      s.upsertFromUser!.run({
        ...input,
        ...anchorToRow(input),
        commit: input.commit ?? null,
        sent: input.sent ? 1 : 0,
        side: input.side ?? 'RIGHT',
        replyTo: input.replyTo ?? null,
        afterRevision: afterRevision ?? null,
        // Left out, the kind stays as it is.
        kind: input.kind === undefined ? null : kindFor(input.viewScope, input.kind),
        now: new Date().toISOString(),
      });
      return mustGet(input.id);
    },
    upsertFromAgent(draft) {
      s.upsertFromAgent!.run({
        ...draft,
        ...anchorToRow(draft),
        kind: kindFor(draft.viewScope, draft.kind),
        now: new Date().toISOString(),
      });
      return mustGet(draft.id);
    },
    moveWithFile,
    delete: (id) => void s.delete!.run(id),
    deleteByIds: (ids) => {
      if (ids.length > 0) deleteByIds(ids);
    },
    listPrDrafts(taskId, provider, number) {
      const rows = (s.listByScope!.all(taskId, prScope(provider, number)) as DiffCommentRow[]).map(
        rowToComment,
      );
      const drafts = rows.filter(isSubmittable);
      return {
        comments: drafts.filter((c) => !isReplyDraft(c)),
        replies: drafts.filter(isReplyDraft),
      };
    },
    prune(taskId, existingFilePaths) {
      const rows = s.pathsByTask!.all(taskId) as Array<{
        id: string;
        file_path: string;
        view_scope: string;
      }>;
      const orphans = computeOrphans(rows, existingFilePaths);
      deleteByIds(orphans);
      return orphans.length;
    },
  };
}

let repo: DiffCommentsRepo | null = null;

/** The app's repo over its database. */
export function diffCommentsRepo(): DiffCommentsRepo {
  if (repo) return repo;
  repo = createDiffCommentsRepo(databaseService.sqlite());
  return repo;
}
