import { isPrScope } from '@shared/prScope';
import { sameLines } from '@shared/diffComments';
import type { DiffComment, DiffCommentInput, DiffCommentMove } from '@shared/types';
import type { WriteResult } from '@renderer/features/editor/__tests__/helpers/workingFiles';

/*
 * Main, as the comments store and the editor's save reach it: the comment
 * rows (as `diffCommentsRepo` keeps them), the files on disk, and the
 * renderer events. Calls wait in one queue and are answered in the order they
 * were asked (`answer`), so a test can leave some in flight while the person
 * goes on typing. What breaks a rule main enforces, or should never be asked,
 * is reported to `violation` rather than thrown.
 */

export interface DiskFile {
  text: string;
  mtimeMs: number;
}

type Handler = (payload: unknown) => void;
const ok = <T>(data: T) => ({ success: true as const, data });

export function createFakeMain(violation: (what: string) => void) {
  const rows = new Map<string, DiffComment>();
  /** The highest revision each id ever had, a deleted row's too (D100). */
  const highest = new Map<string, number>();
  const disk = new Map<string, DiskFile>();
  const queue: Array<() => void> = [];
  const handlers = new Map<string, Set<Handler>>();

  const ask = <T>(work: () => T): Promise<T> =>
    new Promise<T>((resolve) => queue.push(() => resolve(work())));
  const copy = (row: DiffComment): DiffComment => ({ ...row });

  /** `row` at a new revision: one past every revision its id had. */
  const written = (row: DiffComment) => {
    const before = highest.get(row.id) ?? 0;
    if (row.revision <= before) {
      violation(`revision of ${row.id} went from ${before} to ${row.revision}`);
    }
    highest.set(row.id, Math.max(before, row.revision));
    rows.set(row.id, row);
    return copy(row);
  };

  /** `diffCommentsRepo.upsertFromUser`, with the IPC handler's CONFLICT. */
  const upsertFromUser = ({ ifUnchangedSince, afterRevision, ...input }: DiffCommentInput) => {
    const current = rows.get(input.id);
    if (ifUnchangedSince !== undefined && current?.revision !== ifUnchangedSince) {
      return {
        success: false as const,
        error: 'conflict',
        code: 'CONFLICT',
        data: current && copy(current),
      };
    }
    const now = new Date().toISOString();
    const base = current ?? {
      ...input,
      side: input.side ?? 'RIGHT',
      replyTo: input.replyTo ?? null,
      commit: input.commit ?? null,
      kind: input.kind ?? 'note',
      author: 'user' as const,
      revision: 0,
      createdAt: now,
    };
    return ok(
      written({
        ...base,
        filePath: input.filePath,
        text: input.text,
        sent: input.sent,
        viewScope: input.viewScope,
        kind: input.kind ?? base.kind,
        commit: input.commit ?? base.commit,
        author: current && current.text === input.text ? current.author : 'user',
        revision: Math.max(current?.revision ?? 0, afterRevision ?? 0) + 1,
        updatedAt: now,
      }),
    );
  };

  /** `moveEach` over `diffCommentsRepo.moveWithFile`: one move at a time,
   *  a refused one answered where its row is. */
  const move = (taskId: string, moves: readonly DiffCommentMove[]) => {
    const answer: DiffComment[] = [];
    for (const { id, from, to } of moves) {
      const row = rows.get(id);
      if (!row || row.taskId !== taskId) continue;
      if (isPrScope(row.viewScope)) violation(`a working edit asked to move PR draft ${id}`);
      const valid =
        from.startLine >= 1 &&
        from.endLine >= from.startLine &&
        (!to || (to.startLine >= 1 && to.endLine >= to.startLine));
      if (!valid || !sameLines(row, from) || isPrScope(row.viewScope)) {
        answer.push(copy(row));
      } else if (!to) {
        rows.delete(id);
      } else {
        // A move is not a change of the draft: its revision stays.
        const moved = { ...row, startLine: to.startLine, endLine: to.endLine };
        rows.set(id, moved);
        answer.push(copy(moved));
      }
    }
    return ok(answer);
  };

  /** `editorWriteWorking`: refused when the disk moved on since `expectedMtimeMs`. */
  const writeFile = (
    path: string,
    content: string,
    expectedMtimeMs: number,
    fails: boolean,
  ): WriteResult => {
    if (fails) return 'failed';
    const file = disk.get(path)!;
    if (file.mtimeMs !== expectedMtimeMs) return 'stale';
    file.text = content;
    file.mtimeMs += 1;
    return { written: file.mtimeMs };
  };

  return {
    rows,
    disk,
    /** What the renderer's `window.electronAPI` reaches. */
    api: {
      diffCommentsList: ({ taskId }: { taskId: string }) =>
        ask(() => ok([...rows.values()].filter((r) => r.taskId === taskId).map(copy))),
      diffCommentsUpsert: (input: DiffCommentInput) => ask(() => upsertFromUser(input)),
      diffCommentsDelete: ({ id }: { id: string }) =>
        ask(() => {
          rows.delete(id);
          return ok(undefined);
        }),
      diffCommentsMove: ({ taskId, moves }: { taskId: string; moves: DiffCommentMove[] }) =>
        ask(() => move(taskId, moves)),
      on: (channel: string, handler: Handler) => {
        let set = handlers.get(channel);
        if (!set) handlers.set(channel, (set = new Set()));
        set.add(handler);
        return () => void set.delete(handler);
      },
    },
    /** The editor writes the file at `path`, in line with the other calls;
     *  one that `fails` hits a disk error. */
    writeFile: (path: string, content: string, expectedMtimeMs: number, fails = false) =>
      ask(() => writeFile(path, content, expectedMtimeMs, fails)),
    /** The editor reads the file at `path`. */
    readFile: (path: string) => ask(() => ({ ...disk.get(path)! })),
    /** Calls asked and not answered yet. */
    pending: () => queue.length,
    /** Answer the oldest call. */
    answer: () => queue.shift()?.(),
    /** An agent (dashctl) writes a PR draft: a new revision, and the
     *  renderer is told. */
    agentWrites: (row: DiffComment) => {
      const current = rows.get(row.id)!;
      written({
        ...row,
        author: current.text === row.text ? current.author : 'agent',
        revision: current.revision + 1,
      });
      for (const h of handlers.get('diffComments:changed') ?? []) h({ taskId: row.taskId });
    },
    /** A row as it is first stored (a test's seed). */
    seed: (row: DiffComment) => void written({ ...row, revision: 1 }),
  };
}

export type FakeMain = ReturnType<typeof createFakeMain>;
