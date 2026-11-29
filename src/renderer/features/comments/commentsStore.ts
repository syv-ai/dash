import { create } from 'zustand';
import type {
  DiffComment,
  DiffCommentInput,
  DiffCommentKind,
  DiffCommentLines,
  DiffCommentMove,
} from '@shared/types';
import { clearedBySent, linesOf, MAX_DIFF_COMMENT_MOVES, sameLines } from '@shared/diffComments';
import { ipc, toast } from '@renderer/platform';

interface AddInput {
  filePath: string;
  startLine: number;
  endLine: number;
  text: string;
  viewScope: string;
  /** A PR draft reply: the remote thread it answers. */
  replyTo?: string | null;
  /** Defaults to 'note'; a 'comment' is a PR review draft. */
  kind?: DiffCommentKind;
  /** A PR line draft: the PR head its lines are in. */
  commit?: string | null;
  /** The buffer it is written on, when that has unsaved edits: its lines
   *  are the buffer's, not yet the file's. */
  unsavedIn?: string;
}
/** Where a comment is now, as typing in its file moved it. */
export interface MovedRange extends DiffCommentLines {
  id: string;
}

/** What one edit of a buffer did to the comments on its lines. */
export interface BufferEdit {
  /** The ones it moved, at their lines now. */
  moved: ReadonlyArray<MovedRange>;
  /** The ones whose lines it deleted. */
  hidden?: ReadonlyArray<string>;
  /** The buffer's version (Monaco's alternative version id) before the edit
   *  and after it. An undo back to the version before an edit hid a comment
   *  shows it again. */
  before: number;
  now: number;
}

export interface CommentsState {
  taskId: string | null;
  /** The task's comments, each at its lines in its file's buffer: where main
   *  has it, or where the buffer's unsaved edits moved it (D98). One whose
   *  lines they deleted is left out: until an undo brings the lines back or
   *  the edits are given up, and for good once they are saved. */
  byFile: Record<string, DiffComment[]>;
  isReady: boolean;
  disabled: boolean;
}

export interface CommentsActions {
  loadForTask: (taskId: string | null) => Promise<void>;
  /** Refetch the loaded task's comments in place (no empty flash), after
   *  they changed outside the editor. */
  reload: () => Promise<void>;
  addComment: (input: AddInput) => DiffComment | null;
  /** Save new text. `from` is the draft as the person started editing it: if
   *  the agent changed or deleted it meanwhile, nothing is overwritten and the
   *  person chooses (a toast: use mine, or keep theirs). */
  updateText: (id: string, text: string, from?: DiffComment) => void;
  /** Anchor a PR line draft to the PR's head (it was written on an older one). */
  setCommit: (id: string, commit: string) => void;
  remove: (id: string) => void;
  markSent: (ids: ReadonlyArray<string>) => void;
  markUnsent: (id: string) => void;
  /** Remove all sent notes, optionally limited to one view scope. PR comments
   *  stay: sending one to the agent doesn't take it off the PR. */
  clearSent: (scope?: string) => void;
  /** Make a note a PR comment, or back. */
  setKind: (id: string, kind: DiffCommentKind) => void;
  /** What an edit of `buffer` (its model's uri) did to the loaded task's
   *  comments on it: shown at once, and kept beside the buffer until it is
   *  saved (`stageMoves`, `saveMoves`) or its edits are given up
   *  (`dropMoves`). */
  moveRanges: (buffer: string, edit: BufferEdit) => void;
  /** A save of `buffer` begins: where its comments are now is what the save
   *  writes, whatever is typed while the file is written. */
  stageMoves: (buffer: string) => void;
  /** `buffer` was written to disk: where the save found its comments goes
   *  to main, in one write, whichever task they are of. */
  saveMoves: (buffer: string) => Promise<void>;
  /** `buffer`'s unsaved edits are gone: its comments are back where the
   *  file has them. One written on the unsaved buffer has no lines in the
   *  file yet: it goes to `placed` (where the buffer's model tracked it to),
   *  or stays on its lines. */
  dropMoves: (buffer: string, placed?: ReadonlyMap<string, DiffCommentLines>) => Promise<void>;
  /** Delete `taskId`'s comments on paths not among `existingFilePaths`: the
   *  task named, whichever task's comments the store holds. */
  prune: (taskId: string, existingFilePaths: ReadonlySet<string>) => Promise<{ deleted: number }>;
}

export type CommentsStore = CommentsState & CommentsActions;

type ByFile = Record<string, DiffComment[]>;

function groupByFile(comments: readonly DiffComment[]): ByFile {
  const byFile: ByFile = {};
  for (const c of comments) (byFile[c.filePath] ??= []).push(c);
  for (const list of Object.values(byFile)) list.sort((a, b) => a.startLine - b.startLine);
  return byFile;
}
/** `next`, with each file's list that holds the same rows as before kept as
 *  it was: what reads one file doesn't change when another's comments do. */
function keepingSame(prev: ByFile, next: ByFile): ByFile {
  for (const [path, list] of Object.entries(next)) {
    const was = prev[path];
    if (was && was.length === list.length && was.every((c, i) => c === list[i])) next[path] = was;
  }
  return next;
}
const without = (byFile: ByFile, ids: ReadonlySet<string>): ByFile =>
  keepingSame(
    byFile,
    groupByFile(
      Object.values(byFile)
        .flat()
        .filter((c) => !ids.has(c.id)),
    ),
  );
function upsertInto(byFile: ByFile, comment: DiffComment): ByFile {
  const rest = Object.values(byFile)
    .flat()
    .filter((c) => c.id !== comment.id);
  return keepingSame(byFile, groupByFile([...rest, comment]));
}
function findById(byFile: ByFile, id: string): DiffComment | undefined {
  for (const list of Object.values(byFile)) {
    const hit = list.find((c) => c.id === id);
    if (hit) return hit;
  }
  return undefined;
}

/** Task-scoped comments store. Optimistic-applies mutations to local state,
 *  fires the IPC for persistence in the background, and ignores IPC errors
 *  (best-effort persistence; local state is the UI source of truth). Matches
 *  the app's other Zustand stores — driveable under node via getState(). */
export const useCommentsStore = create<CommentsStore>((set, get) => {
  /**
   * How a write is checked against the row in main:
   * - `{ since }`: an edit of the text, from the revision editing began at;
   * - 'current': a change made in the editor (kind, sent, commit), from the
   *   revision the store held when it was made;
   * - 'none': a new row, or the person putting their own text back.
   * A refused write means the agent got there first.
   */
  type Guard = { since: number } | 'current' | 'none';
  type UpsertResponse = Awaited<ReturnType<ReturnType<typeof ipc>['diffCommentsUpsert']>>;
  // One row's writes go one after another, so each builds on the revision the
  // one before it got back.
  const queues = new Map<string, Promise<unknown>>();

  // The revisions the person's own writes took each row through, unbroken
  // (`from` … `at`): a change made at any of them is built on what the person
  // saw, so it is written from the last. Two numbers a row and no chain to
  // follow: main's revisions only grow (D100).
  const own = new Map<string, { from: number; at: number }>();
  const pastOwn = (id: string, revision: number) => {
    const line = own.get(id);
    return line && revision >= line.from && revision <= line.at ? line.at : revision;
  };
  const wrote = (id: string, since: number, to: number) => {
    if (to <= since) return;
    const line = own.get(id);
    own.set(id, { from: line && line.at === since ? line.from : since, at: to });
  };

  /**
   * Write `row` with `patch` (what this write changes), then take main's
   * word on what it decides: its revision, and who owns it (an
   * agent's draft becomes the user's once they change its text). The row,
   * the patch and the revision are the caller's, from when the change was
   * made: a write that waits its turn never reads the store, which may hold
   * another task by then. Its lines are not part of it: main keeps an
   * existing row where it is (`saveMoves` moves it).
   */
  const persist = (
    row: DiffComment,
    patch: Partial<DiffCommentInput> = {},
    guard: Guard = 'current',
  ): Promise<UpsertResponse | undefined> => {
    const from = guard === 'none' ? undefined : guard === 'current' ? row.revision : guard.since;
    const write = async (): Promise<UpsertResponse | undefined> => {
      // Past the person's own writes queued before this one.
      const since = from === undefined ? undefined : pastOwn(row.id, from);
      let resp: UpsertResponse | undefined;
      try {
        resp = await ipc().diffCommentsUpsert({
          id: row.id,
          taskId: row.taskId,
          filePath: row.filePath,
          startLine: row.startLine,
          endLine: row.endLine,
          text: row.text,
          sent: row.sent,
          viewScope: row.viewScope,
          side: row.side,
          replyTo: row.replyTo,
          kind: row.kind,
          commit: row.commit,
          ...patch,
          ...(since === undefined ? {} : { ifUnchangedSince: since }),
        });
      } catch {
        return undefined; // best effort, like the rest of the store
      }
      const saved = resp?.success ? resp.data : undefined;
      if (saved) {
        wrote(saved.id, since ?? row.revision, saved.revision);
        // What this write set, as main has it now (a reload may have come in between).
        const now = find(saved.id);
        if (now) {
          put({
            ...now,
            ...patch,
            revision: Math.max(now.revision, saved.revision),
            updatedAt: saved.updatedAt,
            author: saved.author,
          });
        }
      }
      if (guard === 'current' && resp && !resp.success && resp.code === 'CONFLICT') {
        await get()
          .reload()
          .catch(() => undefined);
        toast.info("The agent changed this draft first, so your change wasn't applied.");
      }
      return resp;
    };
    // With nothing in flight for the row, write now; otherwise after the last one.
    const prev = queues.get(row.id);
    const queued = prev ? prev.then(write, write) : write();
    queues.set(row.id, queued);
    void queued
      .finally(() => {
        if (queues.get(row.id) === queued) queues.delete(row.id);
      })
      .catch(() => undefined);
    return queued;
  };

  /** The agent changed or deleted a draft the person was editing: show it as
   *  it is now, and let them put their text back. */
  const onConflict = async (mine: DiffComment, current: DiffComment | undefined) => {
    await get().reload();
    // Its ✕ keeps theirs (or lets a deleted draft go).
    toast.offer(
      current
        ? 'The agent changed this draft while you were editing it.'
        : 'This draft was deleted while you were editing it (by the agent, or posted by a submit).',
      {
        key: `draft-conflict-${mine.id}`,
        // The person's text lives only here until they choose.
        sticky: true,
        description: mine.text.length > 80 ? `${mine.text.slice(0, 80)}…` : mine.text,
        action: {
          label: current ? 'Use mine' : 'Restore mine',
          onClick: () => {
            if (current) {
              get().updateText(mine.id, mine.text);
            } else {
              // A new row, not sent yet: nothing of the deleted one's is left
              // to save.
              const restored = { ...mine, revision: 0 };
              unsaved.delete(mine.id);
              set((st) => ({ byFile: upsertInto(st.byFile, restored) }));
              void persist(restored, {}, 'none');
            }
          },
        },
      },
    );
  };

  /**
   * What a buffer's unsaved edits did to a comment (D98, D99): kept here,
   * beside the buffer and whichever task the store holds, until main has the
   * comment where the file on disk does. Only the editor moves a working
   * file's comments (agents and dashctl write PR drafts), so main's lines
   * are the ones last written from here.
   */
  interface Unsaved {
    /** The buffer: its model's uri. */
    buffer: string;
    /** The row at the lines main has it at: what its move is written from.
     *  While it is not shown, the row itself: what a change of it acts on. */
    saved: DiffComment;
    /** Its lines in the file on disk: null once a save deleted them,
     *  undefined for one written on the unsaved buffer (no save has placed
     *  it yet). Main is told whenever this is not where it has the row. */
    disk: DiffCommentLines | null | undefined;
    /** Its lines in the buffer: the last ones it had, once an edit deleted them. */
    to: DiffCommentLines;
    /** The buffer's version before the edit that deleted its lines (an undo
     *  back to it shows the comment again); null while it has lines. */
    hiddenAt: number | null;
    /** What the save under way writes: `to`, or null for a hidden one, as
     *  the save began. */
    staged?: DiffCommentLines | null;
  }
  const unsaved = new Map<string, Unsaved>();
  const unsavedIn = (buffer: string) => [...unsaved].filter(([, u]) => u.buffer === buffer);
  const shown = (u: Unsaved) => u.hiddenAt === null && u.disk !== null;
  /** Main has it where the file does. */
  const written = (u: Unsaved) =>
    u.disk !== undefined && u.disk !== null && sameLines(u.saved, u.disk);
  /** Nothing of it is unsaved: the row the store shows is main's. */
  const settled = (u: Unsaved) =>
    written(u) && u.hiddenAt === null && u.staged === undefined && sameLines(u.to, u.saved);
  const forgetSettled = (buffer: string) => {
    for (const [id, u] of unsavedIn(buffer)) if (settled(u)) unsaved.delete(id);
  };

  /**
   * Rows as the store shows them: each where its buffer's unsaved edits have
   * it, and not at all while they have its lines deleted. The one place
   * main's rows meet the unsaved moves, so every listing and every edit
   * agree.
   */
  const project = (rows: readonly DiffComment[]): ByFile =>
    groupByFile(
      rows.flatMap((row) => {
        const mine = unsaved.get(row.id);
        if (!mine) return [row];
        if (!shown(mine)) return [];
        return [sameLines(row, mine.to) ? row : { ...row, ...mine.to }];
      }),
    );

  /** The loaded task's rows, the ones not shown too. */
  const held = (): DiffComment[] => {
    const taskId = get().taskId;
    const rows = Object.values(get().byFile).flat();
    for (const u of unsaved.values())
      if (!shown(u) && u.saved.taskId === taskId) rows.push(u.saved);
    return rows;
  };
  /** Change the unsaved moves, and show the loaded task's rows as they
   *  leave them. */
  const reshow = (change: () => void) => {
    const rows = held();
    change();
    set((s) => ({ byFile: keepingSame(s.byFile, project(rows)) }));
  };

  /** `taskId`'s rows from main, as shown. Main's word on each row replaces
   *  what was held of it, and one it no longer has has nothing left to save. */
  const listed = (taskId: string, rows: DiffComment[]): ByFile => {
    const ids = new Set(rows.map((row) => row.id));
    for (const [id, u] of unsaved)
      if (u.saved.taskId === taskId && !ids.has(id)) unsaved.delete(id);
    for (const row of rows) {
      const mine = unsaved.get(row.id);
      if (mine) mine.saved = row;
    }
    return project(rows);
  };

  /** A comment of the loaded task, shown or not. */
  const find = (id: string): DiffComment | undefined => {
    const mine = unsaved.get(id);
    if (mine && !shown(mine)) return mine.saved.taskId === get().taskId ? mine.saved : undefined;
    return findById(get().byFile, id);
  };
  /** `row` in place of the one held with its id: one that is not shown stays so. */
  const put = (row: DiffComment) => {
    const mine = unsaved.get(row.id);
    if (mine && !shown(mine)) mine.saved = { ...row, ...linesOf(mine.saved) };
    else set((s) => ({ byFile: upsertInto(s.byFile, row) }));
  };

  // One buffer's moves go to main one write after another: each is written
  // from the lines the one before it left.
  const flushes = new Map<string, Promise<void>>();
  /**
   * Tell main where `buffer`'s file has its comments, for each that main has
   * elsewhere: one write. A write that fails leaves them so, and the next
   * flush (the buffer's next save, a reload) sends them again. Main refuses
   * to move a row that is not where the move began; nothing else moves a
   * working file's comments, so one refused is dropped and main's rows read
   * again.
   */
  const flush = (buffer: string): Promise<void> => {
    const write = async () => {
      const byTask = new Map<string, DiffCommentMove[]>();
      for (const [id, u] of unsavedIn(buffer)) {
        if (u.disk === undefined || written(u)) continue;
        const moves = byTask.get(u.saved.taskId) ?? [];
        byTask.set(u.saved.taskId, moves);
        moves.push({ id, from: linesOf(u.saved), to: u.disk });
      }
      // One task's, but for a folder two tasks share; one write, but for
      // more moves than a write takes.
      for (const [taskId, moves] of byTask) {
        for (let i = 0; i < moves.length; i += MAX_DIFF_COMMENT_MOVES) {
          await send(taskId, moves.slice(i, i + MAX_DIFF_COMMENT_MOVES));
        }
      }
    };
    const send = async (taskId: string, moves: DiffCommentMove[]) => {
      let resp: Awaited<ReturnType<ReturnType<typeof ipc>['diffCommentsMove']>> | undefined;
      try {
        resp = await ipc().diffCommentsMove({ taskId, moves });
      } catch {
        resp = undefined;
      }
      if (!resp?.success || !resp.data) return;
      const now = new Map(resp.data.map((row) => [row.id, row]));
      const gone = new Set<string>();
      let refused = false;
      for (const { id, to } of moves) {
        const row = now.get(id);
        const mine = unsaved.get(id);
        if (row && to && sameLines(row, to)) {
          if (mine) mine.saved = { ...mine.saved, ...to };
          continue;
        }
        // Deleted with its lines, or refused.
        unsaved.delete(id);
        if (row) refused = true;
        else gone.add(id);
      }
      if (gone.size > 0) set((s) => ({ byFile: without(s.byFile, gone) }));
      if (refused) {
        await get()
          .reload()
          .catch(() => undefined);
      }
    };
    const prev = flushes.get(buffer);
    const queued = (prev ? prev.then(write) : write()).then(() => forgetSettled(buffer));
    flushes.set(buffer, queued);
    void queued.finally(() => {
      if (flushes.get(buffer) === queued) flushes.delete(buffer);
    });
    return queued;
  };
  /** Send again what an earlier write left unwritten. */
  const flushAll = () => {
    for (const buffer of new Set([...unsaved.values()].map((u) => u.buffer))) void flush(buffer);
  };

  const removeWhere = (pred: (c: DiffComment) => boolean) => {
    if (!get().taskId) return;
    const ids = Object.values(get().byFile)
      .flat()
      .filter(pred)
      .map((c) => c.id);
    if (ids.length === 0) return;
    set((s) => ({ byFile: without(s.byFile, new Set(ids)) }));
    for (const id of ids) {
      unsaved.delete(id);
      void ipc().diffCommentsDelete({ id });
    }
  };

  return {
    taskId: null,
    byFile: {},
    isReady: false,
    disabled: true,

    loadForTask: async (taskId) => {
      set({ taskId, disabled: taskId === null, isReady: false, byFile: {} });
      if (!taskId) {
        set({ isReady: true });
        return;
      }
      const resp = await ipc().diffCommentsList({ taskId });
      // Guard against a racing loadForTask for a different task.
      if (get().taskId !== taskId) return;
      const list = resp.success && resp.data ? resp.data : [];
      // A buffer left unsaved on another task still has its comments where
      // its edits put them.
      set({ byFile: listed(taskId, list), isReady: true });
    },

    reload: async () => {
      const taskId = get().taskId;
      if (!taskId) return;
      const resp = await ipc().diffCommentsList({ taskId });
      if (get().taskId !== taskId || !resp.success || !resp.data) return;
      set((s) => ({ byFile: keepingSame(s.byFile, listed(taskId, resp.data!)) }));
      flushAll();
    },

    addComment: (input) => {
      const taskId = get().taskId;
      if (!taskId) return null;
      const now = new Date().toISOString();
      const comment: DiffComment = {
        id: crypto.randomUUID(),
        taskId,
        filePath: input.filePath,
        startLine: input.startLine,
        endLine: input.endLine,
        text: input.text,
        sent: false,
        viewScope: input.viewScope,
        side: 'RIGHT',
        replyTo: input.replyTo ?? null,
        commit: input.commit ?? null,
        author: 'user',
        kind: input.kind ?? 'note',
        revision: 0,
        createdAt: now,
        updatedAt: now,
      };
      if (input.unsavedIn) {
        unsaved.set(comment.id, {
          buffer: input.unsavedIn,
          saved: comment,
          disk: undefined,
          to: linesOf(comment),
          hiddenAt: null,
        });
      }
      set((s) => ({ byFile: upsertInto(s.byFile, comment) }));
      void persist(comment, {}, 'none');
      return comment;
    },

    updateText: (id, text, from) => {
      if (!get().taskId) return;
      const existing = find(id);
      if (!existing) {
        // Deleted while the person edited it (the reload got here first).
        if (from) void onConflict({ ...from, text }, undefined);
        return;
      }
      const next: DiffComment = { ...existing, text };
      put(next);
      if (!from) {
        void persist(existing, { text });
        return;
      }
      void persist(next, {}, { since: from.revision }).then((resp) => {
        if (resp && !resp.success && resp.code === 'CONFLICT') {
          void onConflict(next, (resp.data as DiffComment | null | undefined) ?? undefined);
        }
      });
    },

    setCommit: (id, commit) => {
      if (!get().taskId) return;
      const existing = find(id);
      if (!existing || existing.commit === commit) return;
      const next: DiffComment = { ...existing, commit };
      put(next);
      void persist(next, { commit });
    },

    remove: (id) => {
      if (!get().taskId) return;
      set((s) => ({ byFile: without(s.byFile, new Set([id])) }));
      unsaved.delete(id);
      void ipc().diffCommentsDelete({ id });
    },

    markSent: (ids) => {
      if (!get().taskId) return;
      for (const id of ids) {
        const existing = find(id);
        if (!existing) continue;
        put({ ...existing, sent: true });
        void persist(existing, { sent: true });
      }
    },

    markUnsent: (id) => {
      if (!get().taskId) return;
      const existing = find(id);
      if (!existing) return;
      put({ ...existing, sent: false });
      void persist(existing, { sent: false });
    },

    clearSent: (scope) => removeWhere((c) => clearedBySent(c, scope)),

    setKind: (id, kind) => {
      if (!get().taskId) return;
      const existing = find(id);
      if (!existing || existing.kind === kind) return;
      const next: DiffComment = { ...existing, kind };
      put(next);
      void persist(next, { kind });
    },

    moveRanges: (buffer, { moved, hidden = [], before, now }) => {
      const taskId = get().taskId;
      if (!taskId) return;
      const mine = (u: Unsaved) => u.buffer === buffer && u.saved.taskId === taskId;
      // An undo back to the version before an edit hid them.
      const restored = [...unsaved.values()].filter(
        (u) => mine(u) && u.hiddenAt === now && !hidden.includes(u.saved.id),
      );
      if (moved.length === 0 && hidden.length === 0 && restored.length === 0) return;
      reshow(() => {
        /** What is unsaved of the shown row `id`, from now on if nothing was. */
        const entry = (id: string): Unsaved | undefined => {
          const known = unsaved.get(id);
          if (known) return mine(known) ? known : undefined;
          const row = findById(get().byFile, id);
          if (!row) return undefined;
          const fresh: Unsaved = {
            buffer,
            saved: row,
            disk: linesOf(row),
            to: linesOf(row),
            hiddenAt: null,
          };
          unsaved.set(id, fresh);
          return fresh;
        };
        for (const u of restored) u.hiddenAt = null;
        for (const to of moved) {
          const u = entry(to.id);
          if (u) u.to = linesOf(to);
        }
        for (const id of hidden) {
          const u = entry(id);
          const row = findById(get().byFile, id);
          if (!u || !row) continue;
          // From here on the row is held only beside the buffer.
          u.saved = { ...row, ...linesOf(u.saved) };
          u.hiddenAt = before;
        }
      });
      // Back where main has them: nothing of those is unsaved.
      forgetSettled(buffer);
    },

    stageMoves: (buffer) => {
      for (const [, u] of unsavedIn(buffer)) u.staged = u.hiddenAt === null ? u.to : null;
    },

    saveMoves: (buffer) => {
      reshow(() => {
        for (const [, u] of unsavedIn(buffer)) {
          if (u.staged === undefined) continue;
          u.disk = u.staged;
          u.staged = undefined;
        }
      });
      return flush(buffer);
    },

    dropMoves: (buffer, placed) => {
      reshow(() => {
        for (const [id, u] of unsavedIn(buffer)) {
          if (u.disk === undefined) u.disk = placed?.get(id) ?? u.to;
          if (u.disk) u.to = u.disk;
          u.hiddenAt = null;
          u.staged = undefined;
        }
      });
      return flush(buffer);
    },

    prune: async (taskId, existingFilePaths) => {
      const resp = await ipc().diffCommentsPruneForTask({
        taskId,
        existingFilePaths: Array.from(existingFilePaths),
      });
      if (!resp.success || !resp.data) return { deleted: 0 };
      if (resp.data.deleted > 0) {
        const list = await ipc().diffCommentsList({ taskId });
        if (get().taskId === taskId && list.success && list.data) {
          set({ byFile: listed(taskId, list.data) });
        }
      }
      return resp.data;
    },
  };
});
