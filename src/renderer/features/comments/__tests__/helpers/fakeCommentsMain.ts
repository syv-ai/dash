import type { DiffComment } from '@shared/diffComments';
import type {
  DiskStamp,
  WriteResult,
} from '@renderer/features/editor/__tests__/helpers/workingFiles';

/*
 * What stands between the renderer and main's own handlers in a test that
 * runs both: one queue the calls wait in, answered in the order they were
 * asked (`answer`), so a test can leave some in flight while the person goes
 * on typing; the files on disk; the renderer events; and a watch on the
 * revisions main hands out. The comment rows are main's: `invoke`
 * runs its registered handler.
 */

export interface DiskFile {
  text: string;
  mtimeMs: number;
}

/** A file's stamp as main's stat has it: its mtime, and its text's size. */
export const stampOf = (file: DiskFile): DiskStamp => ({
  mtimeMs: file.mtimeMs,
  sizeBytes: Buffer.byteLength(file.text),
});

type Handler = (payload: unknown) => void;

export interface FakeMainDeps {
  /** Main's handler of `channel`, on its arguments. */
  invoke(channel: string, args: unknown): unknown;
  /** A rule of main's broken: reported, not thrown. */
  violation(what: string): void;
  /** Main is about to answer a call (the test's clock). */
  answering?(channel: string, args: unknown): void;
}

const CHANNELS = {
  diffCommentsList: 'diffComments:list',
  diffCommentsUpsert: 'diffComments:upsert',
  diffCommentsMove: 'diffComments:move',
  diffCommentsDelete: 'diffComments:delete',
} as const;

export function createFakeMain({ invoke, violation, answering }: FakeMainDeps) {
  /** The highest revision each id was ever written at, a deleted row's too. */
  const highest = new Map<string, number>();
  const disk = new Map<string, DiskFile>();
  const queue: Array<() => void> = [];
  const handlers = new Map<string, Set<Handler>>();

  const ask = <T>(work: () => T | Promise<T>): Promise<T> =>
    new Promise<T>((resolve) => queue.push(() => resolve(work())));

  /** A row main answered with: a write takes it past every revision its id
   *  had; anything else never takes it back. */
  const watch = (row: DiffComment, written: boolean) => {
    const before = highest.get(row.id) ?? 0;
    if (written ? row.revision <= before : row.revision < before) {
      violation(`revision of ${row.id} went from ${before} to ${row.revision}`);
    }
    highest.set(row.id, Math.max(before, row.revision));
  };
  const rowsOf = (resp: unknown): DiffComment[] => {
    const data = (resp as { success?: boolean; data?: unknown } | undefined)?.success
      ? (resp as { data?: unknown }).data
      : undefined;
    return Array.isArray(data)
      ? data
      : data && typeof data === 'object'
        ? [data as DiffComment]
        : [];
  };

  const call =
    (method: keyof typeof CHANNELS) =>
    (args: unknown): Promise<unknown> =>
      ask(async () => {
        const channel = CHANNELS[method];
        answering?.(channel, args);
        const resp = await invoke(channel, args);
        for (const row of rowsOf(resp)) watch(row, method === 'diffCommentsUpsert');
        return resp;
      });

  /** `editorWriteWorking`: refused when the disk moved on since `expected`
   *  (another mtime or size). */
  const writeFile = (
    path: string,
    content: string,
    expected: DiskStamp,
    fails: boolean,
  ): WriteResult => {
    if (fails) return 'failed';
    const file = disk.get(path)!;
    const now = stampOf(file);
    if (now.mtimeMs !== expected.mtimeMs || now.sizeBytes !== expected.sizeBytes) return 'stale';
    file.text = content;
    file.mtimeMs += 1;
    return { written: stampOf(file) };
  };

  const emit = (channel: string, payload: unknown) => {
    for (const h of handlers.get(channel) ?? []) h(payload);
  };

  return {
    disk,
    /** What the renderer's `window.electronAPI` reaches. */
    api: {
      ...Object.fromEntries(
        Object.keys(CHANNELS).map((m) => [m, call(m as keyof typeof CHANNELS)]),
      ),
      on: (channel: string, handler: Handler) => {
        let set = handlers.get(channel);
        if (!set) handlers.set(channel, (set = new Set()));
        set.add(handler);
        return () => void set.delete(handler);
      },
    },
    /** The editor writes the file at `path`, in line with the other calls;
     *  one that `fails` hits a disk error. */
    writeFile: (path: string, content: string, expected: DiskStamp, fails = false) =>
      ask(() => writeFile(path, content, expected, fails)),
    /** The editor reads the file at `path`: its text and stamp. */
    readFile: (path: string) =>
      ask(() => {
        const file = disk.get(path)!;
        return { text: file.text, stamp: stampOf(file) };
      }),
    /** Calls asked and not answered yet. */
    pending: () => queue.length,
    /** Answer the oldest call. */
    answer: () => queue.shift()?.(),
    /** Main writes a row outside the editor (an agent's draft, through
     *  `write`), and the renderer is told. */
    agentWrites(write: () => DiffComment): DiffComment {
      const row = write();
      watch(row, true);
      emit('diffComments:changed', { taskId: row.taskId });
      return row;
    },
    /** A row as a test seeds it. */
    seeded: (row: DiffComment) => watch(row, true),
  };
}

export type FakeMain = ReturnType<typeof createFakeMain>;
