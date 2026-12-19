import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import type { DiffCommentInput, DiffCommentLines } from '@shared/diffComments';

let db: Database.Database;
vi.mock('@main/db/client', () => ({ getRawDb: () => db }));

import { runMigrations } from '@main/db';
import {
  computeOrphans,
  createDiffCommentsRepo,
  DraftConflictError,
  type DiffCommentsRepo,
} from '../diffCommentsRepo';

describe('computeOrphans', () => {
  const row = (id: string, file_path: string, view_scope = 'live') => ({
    id,
    file_path,
    view_scope,
  });

  it('returns ids of comments whose path is not in the existing set', () => {
    const rows = [row('a', 'src/foo.ts'), row('b', 'src/bar.ts'), row('c', 'src/missing.ts')];
    expect(computeOrphans(rows, new Set(['src/foo.ts', 'src/bar.ts']))).toEqual(['c']);
  });

  it('returns every id when the existing set is empty', () => {
    expect(computeOrphans([row('a', 'x'), row('b', 'y')], new Set())).toEqual(['a', 'b']);
  });

  it("keeps PR drafts, whose files needn't exist in the checkout", () => {
    const rows = [row('a', 'gone.ts', 'pr:github:4'), row('b', 'gone.ts', 'commit:abc')];
    expect(computeOrphans(rows, new Set())).toEqual(['b']);
  });
});

describe('diffCommentsRepo', () => {
  let repo: DiffCommentsRepo;
  beforeEach(() => {
    db = new Database(':memory:');
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 't', 'b', '/repo')`,
    ).run();
    repo = createDiffCommentsRepo(db);
  });

  type OnLines = DiffCommentInput & DiffCommentLines;
  const input = (over: Partial<OnLines> = {}): OnLines => ({
    id: 'c1',
    taskId: 't1',
    filePath: 'src/a.ts',
    startLine: 3,
    endLine: 5,
    text: 'hm',
    sent: false,
    viewScope: 'pr:github:4',
    ...over,
  });

  it('round-trips side, replyTo and author', () => {
    expect(repo.upsertFromUser(input({ replyTo: 'T9' }))).toMatchObject({
      side: 'RIGHT',
      replyTo: 'T9',
      author: 'user',
      sent: false,
    });
  });

  it("keeps an agent's draft the agent's until its text changes", () => {
    repo.upsertFromAgent({
      id: 'c1',
      taskId: 't1',
      filePath: 'src/a.ts',
      startLine: 3,
      endLine: 5,
      text: 'agent says',
      viewScope: 'pr:github:4',
      replyTo: null,
      commit: null,
      kind: 'comment',
    });
    // Marked sent from the editor: same text.
    expect(repo.upsertFromUser(input({ text: 'agent says', sent: true })).author).toBe('agent');
    // The user rewrites it.
    expect(repo.upsertFromUser(input({ text: 'mine now' })).author).toBe('user');
  });

  it("lists a PR's comments, not its notes, split into line comments and replies", () => {
    repo.upsertFromUser(input({ id: 'line', kind: 'comment' }));
    repo.upsertFromUser(input({ id: 'reply', replyTo: 'T1', kind: 'comment' }));
    repo.upsertFromUser(input({ id: 'note' }));
    repo.upsertFromUser(input({ id: 'other-pr', viewScope: 'pr:github:5', kind: 'comment' }));
    repo.upsertFromUser(input({ id: 'live', viewScope: 'live' }));
    const { comments, replies } = repo.listPrDrafts('t1', 'github', 4);
    expect(comments.map((c) => c.id)).toEqual(['line']);
    expect(replies.map((c) => c.id)).toEqual(['reply']);
  });

  it('writes a note unless told otherwise, and a comment only on a PR', () => {
    expect(repo.upsertFromUser(input()).kind).toBe('note');
    expect(repo.upsertFromUser(input({ id: 'c2', kind: 'comment' })).kind).toBe('comment');
    expect(repo.upsertFromUser(input({ id: 'c3', kind: 'comment', viewScope: 'live' })).kind).toBe(
      'note',
    );
  });

  it('promotes a note to a comment, and keeps the kind when a write leaves it out', () => {
    repo.upsertFromUser(input());
    expect(repo.upsertFromUser(input({ kind: 'comment' })).kind).toBe('comment');
    expect(repo.upsertFromUser(input({ startLine: 4 })).kind).toBe('comment');
  });

  it("makes the user's draft the agent's when the agent rewrites it, not when it moves it", () => {
    repo.upsertFromUser(input());
    const agentEdit = {
      id: 'c1',
      taskId: 't1',
      filePath: 'src/a.ts',
      startLine: 3,
      endLine: 5,
      text: 'hm',
      viewScope: 'pr:github:4',
      replyTo: null,
      commit: null,
      kind: 'note' as const,
    };
    expect(repo.upsertFromAgent({ ...agentEdit, startLine: 4 }).author).toBe('user');
    expect(repo.upsertFromAgent({ ...agentEdit, text: 'better' }).author).toBe('agent');
  });

  it("writes an agent's note or comment", () => {
    const draft = {
      id: 'a1',
      taskId: 't1',
      filePath: 'src/a.ts',
      startLine: 1,
      endLine: 1,
      text: 'x',
      viewScope: 'pr:ado:9',
      replyTo: null,
      commit: null,
    };
    expect(repo.upsertFromAgent({ ...draft, kind: 'note' }).kind).toBe('note');
    expect(repo.upsertFromAgent({ ...draft, kind: 'comment' }).kind).toBe('comment');
  });

  it('counts a revision: 1 for a new row, one more with every write, whoever writes and however fast', () => {
    const revisions = [1, 2, 3].map((n) => repo.upsertFromUser(input({ text: `v${n}` })).revision);
    expect(revisions).toEqual([1, 2, 3]);
    const { taskId, filePath, viewScope } = input();
    const draft = { id: 'c1', taskId, filePath, startLine: 3, endLine: 5, viewScope };
    expect(
      repo.upsertFromAgent({ ...draft, text: 'theirs', replyTo: null, commit: null, kind: 'note' })
        .revision,
    ).toBe(4);
    expect(
      repo.upsertFromAgent({
        ...draft,
        id: 'c2',
        text: 'x',
        replyTo: null,
        commit: null,
        kind: 'note',
      }).revision,
    ).toBe(1);
  });

  it('refuses a conditional write once the row has moved on, or is gone', () => {
    const read = repo.upsertFromUser(input());
    const theirs = repo.upsertFromUser(input({ text: 'theirs' }));
    let conflict: unknown;
    try {
      repo.upsertFromUser(input({ text: 'mine', ifUnchangedSince: read.revision }));
    } catch (err) {
      conflict = err;
    }
    expect(conflict).toBeInstanceOf(DraftConflictError);
    expect((conflict as DraftConflictError).current?.text).toBe('theirs');
    expect(repo.get('c1')!.text).toBe('theirs');
    expect(
      repo.upsertFromUser(input({ text: 'mine', ifUnchangedSince: theirs.revision })).text,
    ).toBe('mine');
    repo.delete('c1');
    expect(() => repo.upsertFromUser(input({ ifUnchangedSince: theirs.revision }))).toThrow(
      'the draft was deleted',
    );
    expect(repo.get('c1')).toBeUndefined();
  });

  it('records the commit, keeps it when a write leaves it out, and lets an agent move a draft', () => {
    repo.upsertFromUser(input({ commit: 'aaa', kind: 'comment' }));
    expect(repo.upsertFromUser(input({ text: 'x' })).commit).toBe('aaa');
    const moved = repo.upsertFromAgent({
      id: 'c1',
      taskId: 't1',
      filePath: 'src/b.ts',
      startLine: 7,
      endLine: 7,
      text: 'x',
      viewScope: 'pr:github:5',
      replyTo: null,
      commit: 'bbb',
      kind: 'comment',
    });
    expect(moved).toMatchObject({
      filePath: 'src/b.ts',
      viewScope: 'pr:github:5',
      commit: 'bbb',
      startLine: 7,
      author: 'user',
    });
  });

  it('keeps a row where it is when the editor writes it again: only a move moves it', () => {
    repo.upsertFromUser(input({ viewScope: 'live', startLine: 3, endLine: 5 }));
    const saved = repo.upsertFromUser(
      input({ viewScope: 'live', startLine: 9, endLine: 11, text: 'reworded' }),
    );
    expect(saved).toMatchObject({ startLine: 3, endLine: 5, text: 'reworded' });
  });

  describe('a comment on the file as a whole', () => {
    const onFile = { startLine: null, endLine: null } as const;

    it('reads back with no lines, whoever writes it', () => {
      expect(repo.upsertFromUser({ ...input({ id: 'f' }), ...onFile })).toMatchObject(onFile);
      const agent = repo.upsertFromAgent({
        id: 'g',
        taskId: 't1',
        filePath: 'src/a.ts',
        text: 'x',
        viewScope: 'pr:github:4',
        replyTo: null,
        commit: null,
        kind: 'comment',
        ...onFile,
      });
      expect(agent).toMatchObject(onFile);
    });

    it('is stored on line 0, and a row on line 0 reads back as on the whole file', () => {
      repo.upsertFromUser({ ...input({ id: 'f' }), ...onFile });
      expect(
        db.prepare(`SELECT start_line, end_line FROM diff_editor_comments WHERE id = 'f'`).get(),
      ).toEqual({ start_line: 0, end_line: 0 });
      db.prepare(
        `INSERT INTO diff_editor_comments (id, task_id, file_path, start_line, end_line, text, view_scope, created_at, updated_at)
         VALUES ('raw', 't1', 'src/a.ts', 0, 0, 'x', 'live', '', '')`,
      ).run();
      expect(repo.get('raw')).toMatchObject(onFile);
    });

    it("lists ahead of its file's line comments", () => {
      repo.upsertFromUser(input({ id: 'line', startLine: 1, endLine: 1 }));
      repo.upsertFromUser({ ...input({ id: 'file' }), ...onFile });
      expect(repo.listByTask('t1').map((c) => c.id)).toEqual(['file', 'line']);
    });

    it('stays on its file when a save moves lines, and is submitted with the line comments', () => {
      repo.upsertFromUser({ ...input({ id: 'f', viewScope: 'live' }), ...onFile });
      repo.moveWithFile('t1', [{ id: 'f', from: { startLine: 1, endLine: 1 }, to: null }]);
      expect(repo.get('f')).toMatchObject(onFile);

      repo.upsertFromUser({ ...input({ id: 'pr', kind: 'comment' }), ...onFile });
      expect(repo.listPrDrafts('t1', 'github', 4).comments.map((c) => c.id)).toEqual(['pr']);
    });
  });

  describe('the moves a saved file made', () => {
    const live = (id: string, startLine: number, endLine = startLine) =>
      repo.upsertFromUser(input({ id, viewScope: 'live', startLine, endLine }));
    const lines = (startLine: number, endLine = startLine) => ({ startLine, endLine });

    it('moves each comment to its new lines without a new version, and deletes one whose lines went', () => {
      const a = live('a', 3, 5);
      live('b', 8);
      const now = repo.moveWithFile('t1', [
        { id: 'a', from: lines(3, 5), to: lines(6, 8) },
        { id: 'b', from: lines(8), to: null },
      ]);
      expect(now).toEqual([{ ...a, startLine: 6, endLine: 8 }]);
      expect(repo.listByTask('t1')).toEqual([{ ...a, startLine: 6, endLine: 8 }]);
      // Still the version an agent read: its guarded write goes through.
      expect(repo.get('a')!.revision).toBe(a.revision);
    });

    it('leaves a comment that is not where the move began where it is, and never deletes it', () => {
      live('a', 3);
      live('b', 8);
      const agent = { taskId: 't1', filePath: 'src/a.ts', text: 'x', replyTo: null, commit: null };
      repo.upsertFromAgent({
        ...agent,
        id: 'a',
        startLine: 20,
        endLine: 20,
        viewScope: 'live',
        kind: 'note',
      });
      repo.upsertFromAgent({
        ...agent,
        id: 'b',
        startLine: 30,
        endLine: 30,
        viewScope: 'live',
        kind: 'note',
      });
      const now = repo.moveWithFile('t1', [
        { id: 'a', from: lines(3), to: lines(4) },
        { id: 'b', from: lines(8), to: null },
      ]);
      expect(now.map((c) => [c.id, c.startLine])).toEqual([
        ['a', 20],
        ['b', 30],
      ]);
      expect(repo.listByTask('t1').map((c) => [c.id, c.startLine])).toEqual([
        ['a', 20],
        ['b', 30],
      ]);
    });

    it("never moves or deletes a PR's draft, and skips a comment that is gone", () => {
      repo.upsertFromUser(input({ id: 'pr', startLine: 3, endLine: 3 }));
      repo.upsertFromUser(input({ id: 'pr2', startLine: 5, endLine: 5 }));
      const now = repo.moveWithFile('t1', [
        { id: 'pr', from: lines(3), to: lines(9) },
        { id: 'pr2', from: lines(5), to: null },
        { id: 'gone', from: lines(1), to: lines(2) },
      ]);
      expect(now.map((c) => [c.id, c.startLine])).toEqual([
        ['pr', 3],
        ['pr2', 5],
      ]);
      expect(repo.listByTask('t1')).toHaveLength(2);
    });

    it("never moves or deletes another task's comment", () => {
      live('a', 3);
      live('b', 8);
      const now = repo.moveWithFile('t2', [
        { id: 'a', from: lines(3), to: lines(9) },
        { id: 'b', from: lines(8), to: null },
      ]);
      expect(now).toEqual([]);
      expect(repo.listByTask('t1').map((c) => [c.id, c.startLine])).toEqual([
        ['a', 3],
        ['b', 8],
      ]);
    });
  });

  it('deletes by ids, and prunes only non-PR comments on missing files', () => {
    repo.upsertFromUser(input({ id: 'a', viewScope: 'live', filePath: 'gone.ts' }));
    repo.upsertFromUser(input({ id: 'b', filePath: 'gone.ts' }));
    repo.upsertFromUser(input({ id: 'c' }));
    expect(repo.prune('t1', new Set(['src/a.ts']))).toBe(1);
    repo.deleteByIds(['c']);
    expect(repo.listByTask('t1').map((c) => c.id)).toEqual(['b']);
  });
});

describe('migration to notes and comments', () => {
  it('makes the PR drafts written before it comments, and everything else notes', () => {
    db = new Database(':memory:');
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 't', 'b', '/repo')`,
    ).run();
    // Back to before the column: drop it, add rows, migrate again.
    db.exec(`ALTER TABLE diff_editor_comments DROP COLUMN kind`);
    const insert = db.prepare(
      `INSERT INTO diff_editor_comments (id, task_id, file_path, start_line, end_line, text, view_scope)
       VALUES (?, 't1', 'a.ts', 1, 1, 'x', ?)`,
    );
    insert.run('pr', 'pr:github:4');
    insert.run('live', 'live');
    runMigrations({ hasGit: () => false });
    const kinds = createDiffCommentsRepo(db)
      .listByTask('t1')
      .map((c) => [c.id, c.kind]);
    expect(Object.fromEntries(kinds)).toEqual({ live: 'note', pr: 'comment' });
  });
});
