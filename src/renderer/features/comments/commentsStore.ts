import { create } from 'zustand';
import type {
  DiffComment,
  DiffCommentInput,
  DiffCommentKind,
  DiffCommentLines,
  DiffCommentMove,
} from '@shared/types';
import { clearedBySent, linesOf, sameLines } from '@shared/diffComments';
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
}
/** Where a comment is now, as typing in its file moved it. */
export interface MovedRange extends DiffCommentLines {
  id: string;
}

/** What one edit of a buffer did to the comments on its lines. */
export interface BufferEdit {
  /** The ones it moved, at their lines now. One that was hidden shows again
   *  (an undo brought its lines back). */
  moved: ReadonlyArray<MovedRange>;
  /** The ones whose lines it deleted. */
  hidden?: ReadonlyArray<string>;
}

export interface CommentsState {
  taskId: string | null;
  /** The task's comments, each at its lines in its file's buffer: where main
   *  has it, or where the buffer's unsaved edits moved it (D98). One whose
   *  lines they deleted is left out until they are saved or given up. */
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
  /** What an edit of `buffer` (its model's uri) did to the comments of
   *  `filePath`: shown at once, and kept beside the buffer until it is saved
   *  (`saveMoves`) or its edits are given up (`dropMoves`). */
  moveRanges: (buffer: string, filePath: string, edit: BufferEdit) => void;
  /** `buffer` was written to disk: where its edits left its comments goes to
   *  main with it, in one write, whichever task they are of. */
  saveMoves: (buffer: string) => Promise<void>;
  /** `buffer`'s unsaved edits are gone: its comments are back where main
   *  has them. */
  dropMoves: (buffer: string) => void;
  /** Delete `taskId`'s comments on paths not among `existingFilePaths`: the
   *  task named, whichever task's comments the store holds. */
  prune: (taskId: string, existingFilePaths: ReadonlySet<string>) => Promise<{ deleted: number }>;
}

export type CommentsStore = CommentsState & CommentsActions;

// ── pure helpers (ported from the former commentsReducer) ──
function groupByFile(comments: DiffComment[]): Record<string, DiffComment[]> {
  const byFile: Record<string, DiffComment[]> = {};
  for (const c of comments) (byFile[c.filePath] ??= []).push(c);
  for (const list of Object.values(byFile)) list.sort((a, b) => a.startLine - b.startLine);
  return byFile;
}
function stripById(
  byFile: Record<string, DiffComment[]>,
  id: string,
): Record<string, DiffComment[]> {
  const next: Record<string, DiffComment[]> = {};
  for (const [path, list] of Object.entries(byFile)) {
    const filtered = list.filter((c) => c.id !== id);
    if (filtered.length > 0) next[path] = filtered;
  }
  return next;
}
function stripByIds(
  byFile: Record<string, DiffComment[]>,
  ids: ReadonlySet<string>,
): Record<string, DiffComment[]> {
  const next: Record<string, DiffComment[]> = {};
  for (const [path, list] of Object.entries(byFile)) {
    const filtered = list.filter((c) => !ids.has(c.id));
    if (filtered.length > 0) next[path] = filtered;
  }
  return next;
}
function upsertInto(
  byFile: Record<string, DiffComment[]>,
  comment: DiffComment,
): Record<string, DiffComment[]> {
  const next = stripById(byFile, comment.id);
  const list = (next[comment.filePath] ??= []);
  list.push(comment);
  list.sort((a, b) => a.startLine - b.startLine);
  return next;
}
function mapAll(
  byFile: Record<string, DiffComment[]>,
  fn: (c: DiffComment) => DiffComment,
): Record<string, DiffComment[]> {
  const next: Record<string, DiffComment[]> = {};
  for (const [path, list] of Object.entries(byFile)) next[path] = list.map(fn);
  return next;
}
const holdsAny = (byFile: Record<string, DiffComment[]>, ids: ReadonlySet<string>): boolean =>
  Object.values(byFile).some((list) => list.some((c) => ids.has(c.id)));

/** Each of `rows` at its lines: on the row held, or the row itself back in. */
function atLines(
  byFile: Record<string, DiffComment[]>,
  rows: readonly DiffComment[],
): Record<string, DiffComment[]> {
  return rows.reduce(
    (next, row) => upsertInto(next, { ...(findById(next, row.id) ?? row), ...linesOf(row) }),
    byFile,
  );
}
function findById(byFile: Record<string, DiffComment[]>, id: string): DiffComment | undefined {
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
   * - `{ since }`: an edit of the text, from the version editing began at;
   * - 'current': a change made in the editor (kind, sent, commit), from the
   *   version the store held when it was made;
   * - 'none': a new row, or the person putting their own text back.
   * A refused write means the agent got there first.
   */
  type Guard = { since: string } | 'current' | 'none';
  type UpsertResponse = Awaited<ReturnType<ReturnType<typeof ipc>['diffCommentsUpsert']>>;
  // One row's writes go one after another, so each builds on the version the
  // one before it got back.
  const queues = new Map<string, Promise<unknown>>();

  // The versions the person's own writes moved each row through ('id@from' →
  // to): a text edit begun before them is still built on what the person saw.
  const ownVersions = new Map<string, string>();
  const latestOwn = (id: string, version: string) => {
    let v = version;
    for (let next = ownVersions.get(`${id}@${v}`); next; next = ownVersions.get(`${id}@${v}`)) {
      v = next;
    }
    return v;
  };

  /**
   * Write `row` with `patch` (what this write changes), then take main's
   * word on what it decides: its version (updatedAt), and who owns it (an
   * agent's draft becomes the user's once they change its text). The row,
   * the patch and the version are the caller's, from when the change was
   * made: a write that waits its turn never reads the store, which may hold
   * another task by then. Its lines are not part of it: main keeps an
   * existing row where it is (`saveMoves` moves it).
   */
  const persist = (
    row: DiffComment,
    patch: Partial<DiffCommentInput> = {},
    guard: Guard = 'current',
  ): Promise<UpsertResponse | undefined> => {
    const from = guard === 'none' ? undefined : guard === 'current' ? row.updatedAt : guard.since;
    const write = async (): Promise<UpsertResponse | undefined> => {
      // Past the person's own writes queued before this one.
      const since = from === undefined ? undefined : latestOwn(row.id, from);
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
        ownVersions.set(`${saved.id}@${since ?? row.updatedAt}`, saved.updatedAt);
        // What this write set, as main has it now (a reload may have come in between).
        const now = findById(get().byFile, saved.id);
        if (now) {
          set((st) => ({
            byFile: upsertInto(st.byFile, {
              ...now,
              ...patch,
              updatedAt: saved.updatedAt,
              author: saved.author,
            }),
          }));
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
              set((st) => ({ byFile: upsertInto(st.byFile, mine) }));
              void persist(mine, {}, 'none');
            }
          },
        },
      },
    );
  };

  /**
   * What a buffer's unsaved edits did to a comment (D98): kept here, beside
   * the buffer and whichever task the store holds, until the buffer is saved
   * (one write of them all) or its edits are given up.
   */
  interface Unsaved {
    /** The buffer: its model's uri. */
    buffer: string;
    /** The row at the lines main has it at: where it goes back to, what its
     *  move is written from, and what tells a move from outside. */
    saved: DiffComment;
    /** Its lines in the buffer; null once an edit deleted them. */
    to: DiffCommentLines | null;
  }
  const unsaved = new Map<string, Unsaved>();
  const unsavedIn = (buffer: string) => [...unsaved].filter(([, u]) => u.buffer === buffer);

  /**
   * `taskId`'s rows from main as the store shows them: each where its
   * buffer's unsaved edits have it. The one place main's rows meet them, so
   * every listing agrees. A row main no longer has where the move began was
   * moved from outside (an agent): main's lines win, and its unsaved move is
   * forgotten.
   */
  const listed = (taskId: string, rows: DiffComment[]): Record<string, DiffComment[]> => {
    const ids = new Set(rows.map((row) => row.id));
    for (const [id, u] of unsaved)
      if (u.saved.taskId === taskId && !ids.has(id)) unsaved.delete(id);
    return groupByFile(
      rows.flatMap((row) => {
        const mine = unsaved.get(row.id);
        if (!mine) return [row];
        const movedOutside =
          !sameLines(row, mine.saved) ||
          row.filePath !== mine.saved.filePath ||
          row.viewScope !== mine.saved.viewScope;
        if (movedOutside) {
          unsaved.delete(row.id);
          return [row];
        }
        mine.saved = row;
        return mine.to ? [{ ...row, ...mine.to }] : [];
      }),
    );
  };

  /** Main's lines for rows it answered a move with, onto the loaded task's:
   *  ones it had moved meanwhile are adopted where it has them. */
  const adopt = (rows: readonly DiffComment[]) => {
    const taskId = get().taskId;
    const held = get().byFile;
    const changed = rows.filter((row) => {
      if (row.taskId !== taskId || unsaved.has(row.id)) return false;
      const here = findById(held, row.id);
      return !here || !sameLines(here, row);
    });
    if (changed.length > 0) set((s) => ({ byFile: atLines(s.byFile, changed) }));
  };

  const removeWhere = (pred: (c: DiffComment) => boolean) => {
    if (!get().taskId) return;
    const ids: string[] = [];
    for (const list of Object.values(get().byFile))
      for (const c of list) if (pred(c)) ids.push(c.id);
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    set((s) => ({ byFile: stripByIds(s.byFile, idSet) }));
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
      set({ byFile: listed(taskId, resp.data) });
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
        createdAt: now,
        updatedAt: now,
      };
      set((s) => ({ byFile: upsertInto(s.byFile, comment) }));
      void persist(comment, {}, 'none');
      return comment;
    },

    updateText: (id, text, from) => {
      if (!get().taskId) return;
      const existing = findById(get().byFile, id);
      if (!existing) {
        // Deleted while the person edited it (the reload got here first).
        if (from) void onConflict({ ...from, text }, undefined);
        return;
      }
      const next: DiffComment = { ...existing, text };
      set((s) => ({ byFile: upsertInto(s.byFile, next) }));
      if (!from) {
        void persist(existing, { text });
        return;
      }
      void persist(next, {}, { since: from.updatedAt }).then((resp) => {
        if (resp && !resp.success && resp.code === 'CONFLICT') {
          void onConflict(next, (resp.data as DiffComment | null | undefined) ?? undefined);
        }
      });
    },

    setCommit: (id, commit) => {
      if (!get().taskId) return;
      const existing = findById(get().byFile, id);
      if (!existing || existing.commit === commit) return;
      const next: DiffComment = { ...existing, commit };
      set((s) => ({ byFile: upsertInto(s.byFile, next) }));
      void persist(next, { commit });
    },

    remove: (id) => {
      if (!get().taskId) return;
      set((s) => ({ byFile: stripById(s.byFile, id) }));
      unsaved.delete(id);
      void ipc().diffCommentsDelete({ id });
    },

    markSent: (ids) => {
      if (!get().taskId || ids.length === 0) return;
      const idSet = new Set(ids);
      set((s) => ({
        byFile: mapAll(s.byFile, (c) => (idSet.has(c.id) ? { ...c, sent: true } : c)),
      }));
      for (const id of ids) {
        const existing = findById(get().byFile, id);
        if (existing) void persist(existing, { sent: true });
      }
    },

    markUnsent: (id) => {
      if (!get().taskId) return;
      set((s) => ({ byFile: mapAll(s.byFile, (c) => (c.id === id ? { ...c, sent: false } : c)) }));
      const existing = findById(get().byFile, id);
      if (existing) void persist(existing, { sent: false });
    },

    clearSent: (scope) => removeWhere((c) => clearedBySent(c, scope)),

    setKind: (id, kind) => {
      if (!get().taskId) return;
      const existing = findById(get().byFile, id);
      if (!existing || existing.kind === kind) return;
      const next: DiffComment = { ...existing, kind };
      set((s) => ({ byFile: upsertInto(s.byFile, next) }));
      void persist(next, { kind });
    },

    moveRanges: (buffer, filePath, { moved, hidden = [] }) => {
      if (!get().taskId) return;
      const rows = new Map((get().byFile[filePath] ?? []).map((c) => [c.id, c]));
      const place = (id: string, to: DiffCommentLines | null) => {
        const held = unsaved.get(id);
        // A hidden one is held only here.
        const row = rows.get(id) ?? (held && !held.to ? held.saved : undefined);
        if (!row) return;
        const saved = { ...row, ...linesOf(held?.saved ?? row) };
        // Back where main has it: nothing of it is unsaved.
        if (to && sameLines(to, saved)) unsaved.delete(id);
        else unsaved.set(id, { buffer, saved, to });
        if (to) rows.set(id, { ...row, ...to });
        else rows.delete(id);
      };
      for (const to of moved) place(to.id, linesOf(to));
      for (const id of hidden) place(id, null);
      set((s) => {
        const { [filePath]: _before, ...rest } = s.byFile;
        return { byFile: { ...rest, ...groupByFile([...rows.values()]) } };
      });
    },

    saveMoves: async (buffer) => {
      // By value: what is written is the buffer as it was saved, whatever
      // the store holds and wherever typing goes while the write is under way.
      const sent = unsavedIn(buffer);
      if (sent.length === 0) return;
      const moves: DiffCommentMove[] = sent.map(([id, u]) => ({
        id,
        from: linesOf(u.saved),
        to: u.to,
      }));
      let resp: Awaited<ReturnType<ReturnType<typeof ipc>['diffCommentsMove']>>;
      try {
        resp = await ipc().diffCommentsMove({ moves });
      } catch {
        return; // still unsaved: the buffer's next save takes them along
      }
      if (!resp.success || !resp.data) return;
      const now = new Map(resp.data.map((row) => [row.id, row]));
      // The moves stayed held until here, so a listing that crossed the
      // write kept the buffer's lines. What is unsaved from now on:
      // - nothing of a comment main has where it was sent, or deleted;
      // - what typing did to it while the write was under way, from the
      //   lines just written;
      // - nothing of one main left where an agent had moved it meanwhile:
      //   it is shown there (`adopt`).
      const deleted = new Set<string>();
      for (const [id, was] of sent) {
        const row = now.get(id);
        if (!row) deleted.add(id);
        const held = unsaved.get(id);
        if (!held) continue;
        const written = !!row && !!was.to && sameLines(row, was.to);
        if (held === was || !written) unsaved.delete(id);
        else held.saved = { ...held.saved, ...linesOf(row) };
      }
      if (holdsAny(get().byFile, deleted)) {
        set((s) => ({ byFile: stripByIds(s.byFile, deleted) }));
      }
      adopt(resp.data);
    },

    dropMoves: (buffer) => {
      const dropped = unsavedIn(buffer);
      if (dropped.length === 0) return;
      for (const [id] of dropped) unsaved.delete(id);
      const taskId = get().taskId;
      const back = dropped.map(([, u]) => u.saved).filter((row) => row.taskId === taskId);
      if (back.length > 0) set((s) => ({ byFile: atLines(s.byFile, back) }));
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
