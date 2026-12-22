import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { DiffComment, LineComment } from '@shared/diffComments';
// Transforms the graph at collection, which no test's timeout bounds.
import '../module';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));

/** The editor's buffer feed, as the boot module follows it. */
const buffers = vi.hoisted(() => ({
  listener: null as {
    saving(uri: string): void;
    saved(uri: string): void;
    discarded(uri: string): void;
  } | null,
}));
vi.mock('@renderer/features/editor', () => ({
  onBuffer: (listener: typeof buffers.listener) => {
    buffers.listener = listener;
    return () => (buffers.listener = null);
  },
}));

const cmt = (over: Partial<DiffComment> = {}): DiffComment => ({
  id: over.id ?? 'c1',
  taskId: over.taskId ?? 't1',
  filePath: over.filePath ?? 'a.ts',
  startLine: over.startLine ?? 1,
  endLine: over.endLine ?? 2,
  text: over.text ?? 'hello',
  sent: over.sent ?? false,
  viewScope: over.viewScope ?? 'live',
  side: 'RIGHT',
  replyTo: null,
  commit: null,
  author: 'user',
  kind: over.kind ?? 'note',
  revision: over.revision ?? 1,
  createdAt: over.createdAt ?? '2026-01-01T00:00:00Z',
  updatedAt: over.updatedAt ?? '2026-01-01T00:00:00Z',
});

async function freshStore() {
  vi.resetModules();
  const mod = await import('../commentsStore');
  return mod.useCommentsStore;
}

describe('commentsStore', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('hydrates byFile from diffComments:list, grouped + sorted by startLine', async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: [cmt({ id: 'b', startLine: 5 }), cmt({ id: 'a', startLine: 2 })],
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const byFile = useCommentsStore.getState().byFile;
    expect(byFile['a.ts']!.map((c) => c.id)).toEqual(['a', 'b']);
    expect(useCommentsStore.getState().isReady).toBe(true);
    expect(useCommentsStore.getState().taskId).toBe('t1');
  });

  it('addComment optimistically inserts and persists via upsert', async () => {
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const created = useCommentsStore
      .getState()
      .addComment({ filePath: 'a.ts', startLine: 3, endLine: 3, text: 'x', viewScope: 'live' });
    expect(created).not.toBeNull();
    expect(useCommentsStore.getState().byFile['a.ts']).toHaveLength(1);
    expect(api['diffComments:upsert']).toHaveBeenCalledTimes(1);
  });

  it('adds a comment on the whole file ahead of its file’s lines, and writes it with no lines', async () => {
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const { addComment } = useCommentsStore.getState();
    addComment({ filePath: 'a.ts', startLine: 1, endLine: 1, text: 'l', viewScope: 'live' });
    const onFile = addComment({
      filePath: 'a.ts',
      startLine: null,
      endLine: null,
      text: 'f',
      viewScope: 'live',
    })!;
    expect(useCommentsStore.getState().byFile['a.ts']![0]!.id).toBe(onFile.id);
    expect(api['diffComments:upsert']).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: onFile.id, startLine: null, endLine: null }),
    );
  });

  it('mutators no-op when taskId is null (disabled)', async () => {
    const useCommentsStore = await freshStore();
    // never loadForTask → taskId null
    const created = useCommentsStore
      .getState()
      .addComment({ filePath: 'a.ts', startLine: 1, endLine: 1, text: 'x', viewScope: 'live' });
    expect(created).toBeNull();
    expect(useCommentsStore.getState().disabled).toBe(true);
    expect(api['diffComments:upsert']).not.toHaveBeenCalled();
  });

  it('markSent flips sent and persists sent=true for each id', async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a' })] }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().markSent(['a']);
    expect(useCommentsStore.getState().byFile['a.ts']![0]!.sent).toBe(true);
    expect(api['diffComments:upsert']).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a', sent: true }),
    );
  });

  it('remove deletes locally and via IPC', async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a' })] }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().remove('a');
    expect(useCommentsStore.getState().byFile['a.ts']).toBeUndefined();
    expect(api['diffComments:delete']).toHaveBeenCalledWith({ id: 'a' });
  });

  it('clearSent removes only sent comments and deletes each via IPC', async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: [
          cmt({ id: 'a', sent: true }),
          cmt({ id: 'b', sent: false }),
          cmt({ id: 'c', filePath: 'b.ts', sent: true }),
        ],
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().clearSent();
    const byFile = useCommentsStore.getState().byFile;
    expect(byFile['a.ts']!.map((c) => c.id)).toEqual(['b']);
    expect(byFile['b.ts']).toBeUndefined();
    expect(api['diffComments:delete']).toHaveBeenCalledWith({ id: 'a' });
    expect(api['diffComments:delete']).toHaveBeenCalledWith({ id: 'c' });
    expect(api['diffComments:delete']).toHaveBeenCalledTimes(2);
  });

  it('clearSent(scope) only clears sent comments in that scope', async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: [
          cmt({ id: 'a', sent: true, viewScope: 'live' }),
          cmt({ id: 'b', sent: true, viewScope: 'commit:abc' }),
        ],
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().clearSent('commit:abc');
    expect(useCommentsStore.getState().byFile['a.ts']!.map((c) => c.id)).toEqual(['a']);
    expect(api['diffComments:delete']).toHaveBeenCalledWith({ id: 'b' });
    expect(api['diffComments:delete']).toHaveBeenCalledTimes(1);
  });

  it('clearSent never deletes a PR comment, which still goes to the PR', async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: [
          cmt({ id: 'note', sent: true, viewScope: 'pr:github:4' }),
          cmt({ id: 'comment', sent: true, viewScope: 'pr:github:4', kind: 'comment' }),
        ],
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().clearSent();
    expect(useCommentsStore.getState().byFile['a.ts']!.map((c) => c.id)).toEqual(['comment']);
    expect(api['diffComments:delete']).toHaveBeenCalledTimes(1);
  });

  it('adds a comment when asked, and promotes a note to a comment', async () => {
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const base = { filePath: 'a.ts', startLine: 1, endLine: 1, viewScope: 'pr:github:4' };
    const note = useCommentsStore.getState().addComment({ ...base, text: 'n' })!;
    const comment = useCommentsStore
      .getState()
      .addComment({ ...base, text: 'c', kind: 'comment' })!;
    expect(note.kind).toBe('note');
    expect(comment.kind).toBe('comment');
    useCommentsStore.getState().setKind(note.id, 'comment');
    expect(useCommentsStore.getState().byFile['a.ts']!.every((c) => c.kind === 'comment')).toBe(
      true,
    );
    // Queued behind the note's own first write, so it builds on that version.
    await vi.waitFor(() =>
      expect(api['diffComments:upsert']).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: note.id, kind: 'comment' }),
      ),
    );
  });

  it("reloads in place when main says the loaded task's comments changed", async () => {
    api['diffComments:list'] = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [cmt({ id: 'a' })] })
      .mockResolvedValue({
        success: true,
        data: [cmt({ id: 'a' }), cmt({ id: 'agent', startLine: 9 })],
      });
    const useCommentsStore = await freshStore();
    // The comments boot module listens, from boot.
    const { bus, runInit } = await import('@renderer/platform');
    const { commentsModule } = await import('../module');
    const stop = runInit(commentsModule.init);
    const fire = (d: { taskId: string }) => bus.emit('diffComments:changed', d);
    await useCommentsStore.getState().loadForTask('t1');

    fire({ taskId: 'other' });
    await Promise.resolve();
    expect(api['diffComments:list']).toHaveBeenCalledTimes(1);

    fire({ taskId: 't1' });
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']!.map((c) => c.id)).toEqual(['a', 'agent']),
    );
    stop();
  });

  it("saves a buffer's moved comments as they were when the editor began to save it, and drops them when its edits are given up", async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a', startLine: 1, endLine: 1 })] }),
    );
    const useCommentsStore = await freshStore();
    const { runInit } = await import('@renderer/platform');
    const { commentsModule } = await import('../module');
    const stop = runInit(commentsModule.init);
    await useCommentsStore.getState().loadForTask('t1');
    let version = 1;
    const move = (startLine: number) =>
      useCommentsStore.getState().moveRanges('file:///w/a.ts', {
        moved: [{ id: 'a', startLine, endLine: startLine }],
        before: version,
        now: ++version,
      });

    move(3);
    buffers.listener!.discarded('file:///w/a.ts');
    expect(useCommentsStore.getState().byFile['a.ts']![0]!.startLine).toBe(1);

    move(4);
    buffers.listener!.saving('file:///w/a.ts');
    // Typed while the file is written: not in what was saved.
    move(5);
    buffers.listener!.saved('file:///w/a.ts');
    await vi.waitFor(() =>
      expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
        taskId: 't1',
        moves: [{ id: 'a', from: { startLine: 1, endLine: 1 }, to: { startLine: 4, endLine: 4 } }],
      }),
    );
    stop();
    expect(buffers.listener).toBeNull();
  });

  it("addComment keeps a reply draft's thread", async () => {
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const c = useCommentsStore.getState().addComment({
      filePath: 'a.ts',
      startLine: 3,
      endLine: 3,
      text: 'agreed',
      viewScope: 'pr:github:4',
      replyTo: 'T_1',
    });
    expect(c).toMatchObject({ replyTo: 'T_1', author: 'user', side: 'RIGHT' });
    expect(api['diffComments:upsert']).toHaveBeenCalledWith(
      expect.objectContaining({ replyTo: 'T_1' }),
    );
  });

  it("takes main's answer on who owns a draft after its text is edited", async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [{ ...cmt({ id: 'a' }), author: 'agent' }] }),
    );
    api['diffComments:upsert'] = vi.fn((c: unknown) =>
      Promise.resolve({ success: true, data: { ...(c as DiffComment), author: 'user' } }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().updateText('a', 'mine now');
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.author).toBe('user'),
    );
  });

  it("takes main's version of a write, so the next edit builds on it", async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a' })] }),
    );
    api['diffComments:upsert'] = vi.fn((c: unknown) =>
      Promise.resolve({ success: true, data: { ...(c as DiffComment), revision: 7 } }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().markSent(['a']);
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.revision).toBe(7),
    );
  });

  it("saves an edit only if the agent hasn't changed the draft since it began", async () => {
    const theirs = cmt({ id: 'a', text: 'theirs', revision: 2 });
    api['diffComments:list'] = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [cmt({ id: 'a' })] })
      .mockResolvedValue({ success: true, data: [theirs] });
    api['diffComments:upsert'] = vi.fn(() =>
      Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: theirs }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const from = useCommentsStore.getState().byFile['a.ts']![0]!;
    useCommentsStore.getState().updateText('a', 'mine', from);
    expect(api['diffComments:upsert']).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'mine', ifUnchangedSince: from.revision }),
    );
    // Refused: the store shows the agent's version again.
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.text).toBe('theirs'),
    );
  });

  it('builds a change on the row as it is, and drops it if the agent changed the row first', async () => {
    const theirs = cmt({ id: 'a', text: 'theirs', revision: 2 });
    api['diffComments:list'] = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [cmt({ id: 'a', viewScope: 'pr:github:4' })] })
      .mockResolvedValue({ success: true, data: [theirs] });
    api['diffComments:upsert'] = vi.fn(() =>
      Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: theirs }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().setKind('a', 'comment');
    expect(api['diffComments:upsert']).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'comment', ifUnchangedSince: 1 }),
    );
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.text).toBe('theirs'),
    );
  });

  it("doesn't drop an edit of a draft the agent deleted meanwhile", async () => {
    api['diffComments:list'] = vi.fn(() => Promise.resolve({ success: true, data: [] }));
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().updateText('a', 'mine', cmt({ id: 'a' }));
    // Nothing is written behind the person's back; they choose (restore or discard).
    expect(api['diffComments:upsert']).not.toHaveBeenCalled();
    expect(api['diffComments:list']).toHaveBeenCalledTimes(2);
  });

  it("doesn't take the person's own change during an edit for the agent's", async () => {
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a', revision: 1 })] }),
    );
    let version = 1;
    api['diffComments:upsert'] = vi.fn((c: unknown) =>
      Promise.resolve({
        success: true,
        data: { ...(c as DiffComment), revision: ++version },
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const from = useCommentsStore.getState().byFile['a.ts']![0]!;
    // While the edit box is open, the person promotes the draft (v1 → v2).
    useCommentsStore.getState().setKind('a', 'comment');
    useCommentsStore.getState().updateText('a', 'mine', from);
    await vi.waitFor(() =>
      expect(api['diffComments:upsert']).toHaveBeenLastCalledWith(
        expect.objectContaining({ text: 'mine', ifUnchangedSince: 2 }),
      ),
    );
  });
});

/*
 * Where a file's unsaved edits moved its comments: shown at once, kept
 * beside the buffer, written in one move when the buffer is saved, dropped
 * when its edits are given up.
 */
describe('commentsStore: comments moved by unsaved edits', () => {
  const BUFFER = 'file:///w/a.ts';
  let api: ReturnType<typeof makeElectronApiMock>;
  let toast: { info: ReturnType<typeof vi.fn>; offer: ReturnType<typeof vi.fn> };
  /** The buffer's version: a new one with every edit, an earlier one on an undo. */
  let version: number;
  let nextVersion: number;
  beforeEach(async () => {
    api = makeElectronApiMock();
    installWindow(api);
    version = 1;
    nextVersion = 2;
  });
  afterEach(() => resetWindow());

  const at = (id: string, startLine: number, over: Partial<LineComment> = {}) =>
    cmt({ id, startLine, endLine: startLine, ...over });
  const lines = (startLine: number) => ({ startLine, endLine: startLine });
  const lists = (...rows: DiffComment[]) => {
    api['diffComments:list'] = vi.fn(() => Promise.resolve({ success: true, data: rows }));
  };
  type Moves = { moves: Array<{ id: string; to: { startLine: number } | null }> };
  /** Main moves what it is asked to, and answers with the rows left. */
  const mainMoves = () => {
    api['diffComments:move'] = vi.fn(({ moves }: Moves) =>
      Promise.resolve({
        success: true,
        data: moves.flatMap((m) => (m.to ? [at(m.id, m.to.startLine)] : [])),
      }),
    ) as never;
  };
  /** A store on task t1 with main's `rows`. */
  async function loaded(...rows: DiffComment[]) {
    lists(...rows);
    mainMoves();
    const useCommentsStore = await freshStore();
    toast = (await import('@renderer/platform')).toast as never;
    toast.info.mockClear();
    toast.offer.mockClear();
    await useCommentsStore.getState().loadForTask('t1');
    const store = useCommentsStore.getState;
    const moved = (to: Record<string, number>) =>
      Object.entries(to).map(([id, line]) => ({ id, ...lines(line) }));
    return {
      store,
      shown: () =>
        (useCommentsStore.getState().byFile['a.ts'] ?? []).map((c) => [c.id, c.startLine]),
      /** An edit of the buffer: where it moved comments to, and the ones it hid. */
      edit: (to: Record<string, number>, hidden: string[] = []) =>
        store().moveRanges(BUFFER, {
          moved: moved(to),
          hidden,
          before: version,
          now: (version = nextVersion++),
        }),
      /** An undo of the buffer, back to version `back`. */
      undo: (back: number, to: Record<string, number> = {}) =>
        store().moveRanges(BUFFER, { moved: moved(to), before: version, now: (version = back) }),
      /** The editor saves the buffer as it is now. */
      save: () => {
        store().stageMoves(BUFFER);
        return store().saveMoves(BUFFER);
      },
    };
  }
  const written = (...moves: unknown[]) => ({ taskId: 't1', moves });

  it('typing moves them at once and writes nothing; the save writes them all in one move', async () => {
    const { shown, edit, save } = await loaded(at('a', 1), at('b', 5), at('c', 9), at('d', 20));
    // Lines typed above a and b; the lines c was on deleted; d untouched.
    edit({ a: 2 }, ['c']);
    edit({ a: 3, b: 6 });
    expect(shown()).toEqual([
      ['a', 3],
      ['b', 6],
      ['d', 20],
    ]);
    // Quit now and main has every comment where the file on disk has it.
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:upsert']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();

    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written(
        { id: 'a', from: lines(1), to: lines(3) },
        { id: 'c', from: lines(9), to: null },
        { id: 'b', from: lines(5), to: lines(6) },
      ),
    );
    expect(api['diffComments:upsert']).not.toHaveBeenCalled();
    // Nothing is left to save.
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledTimes(1);
  });

  it('giving the edits up puts them back where the file has them, a hidden one too', async () => {
    const { store, shown, edit, save } = await loaded(at('a', 1), at('c', 9));
    edit({ a: 4 }, ['c']);
    await store().dropMoves(BUFFER);
    expect(shown()).toEqual([
      ['a', 1],
      ['c', 9],
    ]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
  });

  it('an undo back to the version before its lines went shows a hidden one again; back on its saved lines, nothing is left to save', async () => {
    const { shown, edit, undo, save } = await loaded(at('a', 1), at('c', 9));
    edit({ a: 2 }, ['c']);
    edit({ a: 3 });
    // Not the version before the edit that hid c.
    undo(2, { a: 2 });
    expect(shown()).toEqual([['a', 2]]);
    undo(1, { a: 1 });
    expect(shown()).toEqual([
      ['a', 1],
      ['c', 9],
    ]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
  });

  it('a hidden comment outlives a reload and a switch of task: the undo after still shows it, and the save deletes nothing', async () => {
    const { store, shown, edit, undo, save } = await loaded(at('a', 1), at('c', 9));
    edit({}, ['c']);
    await store().reload();
    lists();
    await store().loadForTask('t2');
    lists(at('a', 1), at('c', 9));
    await store().loadForTask('t1');
    expect(shown()).toEqual([['a', 1]]);
    undo(1);
    expect(shown()).toEqual([
      ['a', 1],
      ['c', 9],
    ]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('a change of a hidden comment is made to the row held for it: it stays hidden, nobody is told the agent deleted it, and the undo shows it as changed', async () => {
    const c = at('c', 9, { revision: 1 });
    const { store, shown, edit, undo, save } = await loaded(at('a', 1), c);
    let saves = 1;
    api['diffComments:upsert'] = vi.fn((row: DiffComment) =>
      Promise.resolve({ success: true, data: { ...row, revision: ++saves } }),
    ) as never;
    // The composer was open on c when its lines were deleted.
    edit({}, ['c']);
    store().updateText('c', 'reworded', c);
    store().setKind('c', 'comment');
    store().markSent(['c']);
    await vi.waitFor(() => expect(api['diffComments:upsert']).toHaveBeenCalledTimes(3));
    expect(api['diffComments:upsert'].mock.calls[0]![0]).toMatchObject({
      id: 'c',
      text: 'reworded',
      ifUnchangedSince: 1,
    });
    expect(shown()).toEqual([['a', 1]]);
    expect(toast.offer).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();

    undo(1);
    expect(store().byFile['a.ts']![1]).toMatchObject({
      id: 'c',
      startLine: 9,
      text: 'reworded',
      kind: 'comment',
      sent: true,
      revision: 4,
    });
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('a listing keeps them where the buffer has them: a reload, a prune, and one that crosses the save', async () => {
    const { store, shown, edit, save } = await loaded(at('a', 10), at('c', 30));
    edit({ a: 15 }, ['c']);
    await store().reload();
    expect(shown()).toEqual([['a', 15]]);

    api['diffComments:pruneForTask'] = vi.fn(() =>
      Promise.resolve({ success: true, data: { deleted: 1 } }),
    );
    await store().prune('t1', new Set(['a.ts']));
    expect(shown()).toEqual([['a', 15]]);

    // The save is under way: main still lists the old lines to a reload sent before it.
    let answer!: (rows: DiffComment[]) => void;
    api['diffComments:move'] = vi.fn(
      () => new Promise((resolve) => (answer = (data) => resolve({ success: true, data }))),
    ) as never;
    const saving = save();
    await store().reload();
    expect(shown()).toEqual([['a', 15]]);
    answer([at('a', 15)]);
    await saving;
    // Saved: main's word is the lines from here on.
    lists(at('a', 15));
    await store().reload();
    expect(shown()).toEqual([['a', 15]]);
    expect(api['diffComments:move']).toHaveBeenCalledTimes(1);
  });

  it('what the save writes is where the comments were when it began, whatever is typed while the file is written', async () => {
    const { store, shown, edit, save } = await loaded(at('a', 10), at('c', 30));
    edit({ a: 11 });
    store().stageMoves(BUFFER);
    edit({ a: 12 }, ['c']);
    await store().saveMoves(BUFFER);
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written({ id: 'a', from: lines(10), to: lines(11) }),
    );
    // The rest is still unsaved: shown, and given up with the edits.
    expect(shown()).toEqual([['a', 12]]);
    await store().dropMoves(BUFFER);
    expect(shown()).toEqual([
      ['a', 11],
      ['c', 30],
    ]);
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledTimes(1);
  });

  it('one save after another: the second is written after the first, from the lines it left', async () => {
    const { shown, edit, save } = await loaded(at('a', 10));
    const answers: Array<() => void> = [];
    api['diffComments:move'] = vi.fn(
      ({ moves }: Moves) =>
        new Promise((resolve) =>
          answers.push(() =>
            resolve({ success: true, data: moves.map((m) => at(m.id, m.to!.startLine)) }),
          ),
        ),
    ) as never;
    edit({ a: 11 });
    const first = save();
    edit({ a: 12 });
    const second = save();
    expect(api['diffComments:move']).toHaveBeenCalledTimes(1);
    answers[0]!();
    await first;
    await vi.waitFor(() => expect(api['diffComments:move']).toHaveBeenCalledTimes(2));
    expect(api['diffComments:move']).toHaveBeenLastCalledWith(
      written({ id: 'a', from: lines(11), to: lines(12) }),
    );
    answers[1]!();
    await second;
    expect(shown()).toEqual([['a', 12]]);
  });

  it('a write that failed is sent again: by the next reload, or by the next save', async () => {
    const { store, shown, edit, save } = await loaded(at('a', 10), at('b', 20));
    edit({ a: 11 });
    api['diffComments:move'] = vi.fn(() => Promise.reject(new Error('main is busy'))) as never;
    await save();
    expect(shown()).toEqual([
      ['a', 11],
      ['b', 20],
    ]);
    mainMoves();
    await store().reload();
    await vi.waitFor(() =>
      expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
        written({ id: 'a', from: lines(10), to: lines(11) }),
      ),
    );

    // A failed answer: the next save takes it along, with no edit since.
    edit({ b: 21 });
    api['diffComments:move'] = vi.fn(() =>
      Promise.resolve({ success: false, error: 'no' }),
    ) as never;
    await save();
    mainMoves();
    await store().saveMoves(BUFFER);
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written({ id: 'b', from: lines(20), to: lines(21) }),
    );
    // And the edits given up after a failed write leave main to be told where the file has it.
    edit({ b: 22 });
    await store().dropMoves(BUFFER);
    expect(shown()).toEqual([
      ['a', 11],
      ['b', 21],
    ]);
    expect(api['diffComments:move']).toHaveBeenCalledTimes(1);
  });

  it('a move main refuses is dropped, and its rows read again', async () => {
    const { shown, edit, save } = await loaded(at('a', 10), at('c', 30));
    edit({ a: 11 }, ['c']);
    // Main has them elsewhere: nothing else moves a working file's comments, so this is a bug's doing.
    api['diffComments:move'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [at('a', 50), at('c', 60)] }),
    );
    lists(at('a', 50), at('c', 60));
    await save();
    expect(shown()).toEqual([
      ['a', 50],
      ['c', 60],
    ]);
    expect(toast.info).not.toHaveBeenCalled();
    // Nothing of them is left to save.
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledTimes(1);
  });

  it("an agent's new text for a moved comment arrives with no conflict: the comment stays where typing has it", async () => {
    const { store, edit } = await loaded(at('a', 10, { revision: 1 }));
    edit({ a: 13 });
    lists(at('a', 10, { text: 'the agent rewrote it', author: 'agent', revision: 2 }));
    await store().reload();
    expect(store().byFile['a.ts']![0]).toMatchObject({
      startLine: 13,
      text: 'the agent rewrote it',
      revision: 2,
    });
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.offer).not.toHaveBeenCalled();
  });

  it('typing on while the write is under way stays unsaved, from the lines just written', async () => {
    const { shown, edit, save } = await loaded(at('a', 10));
    edit({ a: 11 });
    let answer!: (rows: DiffComment[]) => void;
    api['diffComments:move'] = vi.fn(
      () => new Promise((resolve) => (answer = (data) => resolve({ success: true, data }))),
    ) as never;
    const saving = save();
    edit({ a: 12 });
    answer([at('a', 11)]);
    await saving;
    expect(shown()).toEqual([['a', 12]]);
    mainMoves();
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written({ id: 'a', from: lines(11), to: lines(12) }),
    );
  });

  describe('a comment written on a buffer with unsaved edits', () => {
    const add = (store: () => { addComment: (i: never) => DiffComment | null }, line: number) =>
      store().addComment({
        filePath: 'a.ts',
        startLine: line,
        endLine: line,
        text: 'new',
        viewScope: 'live',
        unsavedIn: BUFFER,
      } as never)!.id;

    it('is on the file’s lines once it is saved: nothing to move, or its move from the lines it was written on', async () => {
      const { store, shown, edit, save } = await loaded(at('a', 10));
      edit({ a: 12 });
      const id = add(store, 5);
      await save();
      expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
        written({ id: 'a', from: lines(10), to: lines(12) }),
      );
      const other = add(store, 7);
      edit({ [other]: 8 });
      await save();
      expect(api['diffComments:move']).toHaveBeenLastCalledWith(
        written({ id: other, from: lines(7), to: lines(8) }),
      );
      expect(shown()).toEqual([
        [id, 5],
        [other, 8],
        ['a', 12],
      ]);
    });

    it('goes where the buffer’s model has it when the edits are given up, and main is told', async () => {
      const { store, shown, edit } = await loaded(at('a', 10));
      // Two lines typed at the top, then a comment on what is line 3 of the file.
      edit({ a: 12 });
      const id = add(store, 5);
      // The undo takes the two lines back: the model has it on line 3.
      await store().dropMoves(BUFFER, new Map([[id, lines(3)]]));
      expect(shown()).toEqual([
        [id, 3],
        ['a', 10],
      ]);
      expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
        written({ id, from: lines(5), to: lines(3) }),
      );
    });

    it('stays on its lines when the buffer closes with its edits: no model is left to say where', async () => {
      const { store, shown, edit } = await loaded(at('a', 10));
      edit({ a: 12 });
      const id = add(store, 5);
      await store().dropMoves(BUFFER);
      expect(shown()).toEqual([
        [id, 5],
        ['a', 10],
      ]);
      expect(api['diffComments:move']).not.toHaveBeenCalled();
    });
  });

  it('more moves than one write takes go in several, one after another', async () => {
    const { MAX_DIFF_COMMENT_MOVES } = await import('@shared/diffComments');
    const count = MAX_DIFF_COMMENT_MOVES + 3;
    const rows = Array.from({ length: count }, (_, i) => at(`c${i}`, i + 1));
    const { edit, save } = await loaded(...rows);
    edit(Object.fromEntries(rows.map((row) => [row.id, row.startLine! + 1])));
    await save();
    const sizes = (api['diffComments:move'].mock.calls as unknown as Array<[Moves]>).map(
      ([args]) => args.moves.length,
    );
    expect(sizes).toEqual([MAX_DIFF_COMMENT_MOVES, 3]);
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledTimes(2);
  });

  it("a buffer left unsaved on another task keeps its comments' lines, and its save writes them from there", async () => {
    const { store, shown, edit, save } = await loaded(at('a', 10));
    edit({ a: 14 });
    lists();
    await store().loadForTask('t2');
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    // Saved from the other task (the two share the folder): by value, not
    // from the store, which holds t2's.
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written({ id: 'a', from: lines(10), to: lines(14) }),
    );

    // And one never saved is still where typing left it on the way back.
    lists(at('a', 14));
    await store().loadForTask('t1');
    edit({ a: 16 });
    lists();
    await store().loadForTask('t2');
    lists(at('a', 14));
    await store().loadForTask('t1');
    expect(shown()).toEqual([['a', 16]]);
  });

  it('a save that lands after its buffer closed still writes where it found the comments: the close does not take the moves back', async () => {
    const { store, shown, edit } = await loaded(at('a', 10), at('c', 30));
    edit({ a: 12 }, ['c']);
    store().stageMoves(BUFFER);
    // The tab closes with the write under way: no model is left to place them.
    await store().dropMoves(BUFFER);
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(shown()).toEqual([
      ['a', 10],
      ['c', 30],
    ]);
    await store().saveMoves(BUFFER);
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written({ id: 'a', from: lines(10), to: lines(12) }, { id: 'c', from: lines(30), to: null }),
    );
    expect(shown()).toEqual([['a', 12]]);
    // Nothing of them is left unsaved.
    api['diffComments:move'].mockClear();
    await store().saveMoves(BUFFER);
    expect(api['diffComments:move']).not.toHaveBeenCalled();
  });

  it('a save that lands after its buffer closed and opened again leaves the comments where the new buffer has them', async () => {
    const { store, shown, edit } = await loaded(at('a', 10));
    edit({ a: 12 });
    store().stageMoves(BUFFER);
    await store().dropMoves(BUFFER);
    // Opened again on the file as it was, and typed in.
    edit({ a: 11 });
    await store().saveMoves(BUFFER);
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith(
      written({ id: 'a', from: lines(10), to: lines(12) }),
    );
    expect(shown()).toEqual([['a', 11]]);
  });

  it('a save that wrote nothing leaves the moves unsaved, and one whose buffer closed meanwhile where the file has them', async () => {
    const { store, shown, edit, save } = await loaded(at('a', 10), at('c', 30));
    edit({ a: 12 }, ['c']);
    store().stageMoves(BUFFER);
    await store().unstageMoves(BUFFER);
    expect(shown()).toEqual([['a', 12]]);
    expect(api['diffComments:move']).not.toHaveBeenCalled();

    store().stageMoves(BUFFER);
    await store().dropMoves(BUFFER);
    await store().unstageMoves(BUFFER);
    expect(shown()).toEqual([
      ['a', 10],
      ['c', 30],
    ]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
  });

  describe('a draft changed or deleted under an edit of it, while its lines are hidden', () => {
    /** The toast's offer to put the person's text back. */
    const offered = () => toast.offer.mock.calls.at(-1)![1] as { action: { onClick(): void } };

    it('"Restore mine" writes it as a new row on the lines main had it at, and the save of the buffer deletes nothing', async () => {
      const c = at('c', 9, { revision: 3 });
      const { store, shown, edit, save } = await loaded(at('a', 1), c);
      edit({}, ['c']);
      // Main no longer has it (posted by a submit): the edit is refused.
      api['diffComments:upsert'] = vi.fn(() =>
        Promise.resolve({ success: false, code: 'CONFLICT', error: 'deleted', data: null }),
      ) as never;
      lists(at('a', 1));
      store().updateText('c', 'reworded', c);
      await vi.waitFor(() => expect(toast.offer).toHaveBeenCalledTimes(1));
      expect(shown()).toEqual([['a', 1]]);

      api['diffComments:upsert'] = vi.fn((row: DiffComment) =>
        Promise.resolve({ success: true, data: { ...row, revision: 4 } }),
      ) as never;
      offered().action.onClick();
      expect(api['diffComments:upsert']).toHaveBeenCalledExactlyOnceWith(
        expect.not.objectContaining({ ifUnchangedSince: expect.anything() }),
      );
      // Past the revision the deleted row reached: a read of it is stale.
      expect(api['diffComments:upsert'].mock.calls[0]![0]).toMatchObject({
        id: 'c',
        text: 'reworded',
        startLine: 9,
        afterRevision: 3,
      });
      expect(shown()).toEqual([
        ['a', 1],
        ['c', 9],
      ]);
      await vi.waitFor(() => expect(store().byFile['a.ts']![1]!.revision).toBe(4));
      await save();
      expect(api['diffComments:move']).not.toHaveBeenCalled();
      expect(api['diffComments:delete']).not.toHaveBeenCalled();
    });

    it('"Use mine" writes the text over the agent’s, from the revision it is at; it stays hidden, and the undo shows it with the person’s text', async () => {
      const c = at('c', 9, { revision: 3 });
      const agents = at('c', 9, { revision: 4, text: 'the agent’s', author: 'agent' });
      const { store, shown, edit, undo, save } = await loaded(at('a', 1), c);
      edit({}, ['c']);
      api['diffComments:upsert'] = vi.fn(() =>
        Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: agents }),
      ) as never;
      lists(at('a', 1), agents);
      store().updateText('c', 'reworded', c);
      await vi.waitFor(() => expect(toast.offer).toHaveBeenCalledTimes(1));
      expect(shown()).toEqual([['a', 1]]);

      api['diffComments:upsert'] = vi.fn((row: DiffComment) =>
        Promise.resolve({ success: true, data: { ...row, revision: 5 } }),
      ) as never;
      offered().action.onClick();
      expect(api['diffComments:upsert']).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'c', text: 'reworded', ifUnchangedSince: 4 }),
      );
      await vi.waitFor(() => expect(api['diffComments:upsert']).toHaveReturned());
      expect(shown()).toEqual([['a', 1]]);
      undo(1);
      await vi.waitFor(() =>
        expect(store().byFile['a.ts']![1]).toMatchObject({
          id: 'c',
          startLine: 9,
          text: 'reworded',
          revision: 5,
        }),
      );
      await save();
      expect(api['diffComments:move']).not.toHaveBeenCalled();
      expect(api['diffComments:delete']).not.toHaveBeenCalled();
    });

    it('still offers the person their text when the reload after the refusal fails', async () => {
      const c = at('c', 9, { revision: 3 });
      const { store } = await loaded(c);
      api['diffComments:upsert'] = vi.fn(() =>
        Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: c }),
      ) as never;
      api['diffComments:list'] = vi.fn(() => Promise.reject(new Error('main is gone')));
      store().updateText('c', 'reworded', c);
      await vi.waitFor(() => expect(toast.offer).toHaveBeenCalledTimes(1));
      expect(toast.offer.mock.calls[0]![1]).toMatchObject({ description: 'reworded' });
    });
  });

  describe('the tasks held beside the one shown', () => {
    const listsByTask = (rows: Record<string, DiffComment[]>) => {
      api['diffComments:list'] = vi.fn(({ taskId }: { taskId: string }) =>
        Promise.resolve({ success: true, data: rows[taskId] ?? [] }),
      ) as never;
    };
    const their = (id: string, startLine: number) => at(id, startLine, { taskId: 't2' });
    const linesOf = (store: () => { byTask: Record<string, Record<string, DiffComment[]>> }) =>
      Object.fromEntries(
        Object.entries(store().byTask).map(([taskId, byFile]) => [
          taskId,
          (byFile['a.ts'] ?? []).map((c) => [c.id, c.startLine]),
        ]),
      );

    it('holds the comments of the tasks asked for, reads each once, and lets go of the ones no longer asked for', async () => {
      const { store } = await loaded(at('a', 10));
      listsByTask({ t1: [at('a', 10)], t2: [their('n', 20)] });
      store().holdTasks(['t1', 't2']);
      store().holdTasks(['t1', 't2']);
      await vi.waitFor(() => expect(store().byTask).toHaveProperty('t2'));
      expect(api['diffComments:list']).toHaveBeenCalledExactlyOnceWith({ taskId: 't2' });
      expect(linesOf(store)).toEqual({ t1: [['a', 10]], t2: [['n', 20]] });
      expect(store().byFile).toBe(store().byTask.t1);

      store().holdTasks([]);
      expect(linesOf(store)).toEqual({ t1: [['a', 10]] });
    });

    it('showing a task that is held shows it at once, keeps the other, and an edit of the buffer moves both', async () => {
      const { store, edit } = await loaded(at('a', 10));
      listsByTask({ t1: [at('a', 10)], t2: [their('n', 20)] });
      store().holdTasks(['t1', 't2']);
      await vi.waitFor(() => expect(store().byTask).toHaveProperty('t2'));
      const switching = store().loadForTask('t2');
      expect(store()).toMatchObject({ taskId: 't2', isReady: true });
      expect(store().byFile['a.ts']!.map((c) => c.id)).toEqual(['n']);
      edit({ a: 12, n: 22 });
      await switching;
      expect(linesOf(store)).toEqual({ t1: [['a', 12]], t2: [['n', 22]] });
    });

    it('reads a held task again when main says its comments changed, shown or not', async () => {
      const { store } = await loaded(at('a', 10));
      const { bus, runInit } = await import('@renderer/platform');
      const { commentsModule } = await import('../module');
      const stop = runInit(commentsModule.init);
      listsByTask({ t1: [at('a', 10)], t2: [their('n', 20)] });
      store().holdTasks(['t2']);
      await vi.waitFor(() => expect(store().byTask).toHaveProperty('t2'));
      listsByTask({ t1: [at('a', 10)], t2: [their('n', 20), their('m', 30)] });
      bus.emit('diffComments:changed', { taskId: 't2' });
      await vi.waitFor(() =>
        expect(linesOf(store).t2).toEqual([
          ['n', 20],
          ['m', 30],
        ]),
      );
      const calls = api['diffComments:list'].mock.calls.length;
      bus.emit('diffComments:changed', { taskId: 'not-held' });
      expect(api['diffComments:list']).toHaveBeenCalledTimes(calls);
      stop();
    });
  });

  it('a deleted comment has no move left to save', async () => {
    const { store, edit, save } = await loaded(at('a', 10), at('b', 20, { sent: true }));
    edit({ a: 11, b: 21 });
    store().remove('a');
    store().clearSent();
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
  });
});

describe('commentsStore: a write that waits its turn', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  const SAME_MS = '2026-11-29T10:00:00.000Z';
  /** Main's rows: a revision one more with every write, all stamped with one
   *  millisecond, and a guarded write refused unless the row is at the
   *  revision it names. */
  function main() {
    const rows = new Map<string, DiffComment>();
    const guards: Array<number | undefined> = [];
    api['diffComments:upsert'] = vi.fn((input: DiffComment & { ifUnchangedSince?: number }) => {
      const { ifUnchangedSince, ...row } = input;
      const current = rows.get(row.id);
      guards.push(ifUnchangedSince);
      if (ifUnchangedSince !== undefined && current?.revision !== ifUnchangedSince) {
        return Promise.resolve({
          success: false,
          code: 'CONFLICT',
          error: 'changed',
          data: current,
        });
      }
      const saved = {
        ...row,
        author: 'user' as const,
        createdAt: current?.createdAt ?? SAME_MS,
        updatedAt: SAME_MS,
        revision: (current?.revision ?? 0) + 1,
      };
      rows.set(row.id, saved);
      return Promise.resolve({ success: true, data: saved });
    }) as never;
    return { rows, guards };
  }

  it('a new comment answered in the millisecond it was written in, then sent, promoted and reworded: every write goes through, each from the revision the last one got', async () => {
    vi.useFakeTimers({ now: new Date(SAME_MS), toFake: ['Date'] });
    try {
      const { rows, guards } = main();
      const toast = (await import('@renderer/platform')).toast as unknown as {
        info: ReturnType<typeof vi.fn>;
        offer: ReturnType<typeof vi.fn>;
      };
      toast.info.mockClear();
      toast.offer.mockClear();
      const useCommentsStore = await freshStore();
      await useCommentsStore.getState().loadForTask('t1');
      const store = useCommentsStore.getState;
      const created = store().addComment({
        filePath: 'a.ts',
        startLine: 3,
        endLine: 3,
        text: 'x',
        viewScope: 'pr:github:4',
      })!;
      expect(created.revision).toBe(0);
      // Before main answers, and after: main stamps the row with the very
      // time the editor did, which told the two versions apart no more.
      store().markSent([created.id]);
      await vi.waitFor(() => expect(rows.get(created.id)?.revision).toBe(2));
      expect(rows.get(created.id)!.updatedAt).toBe(created.updatedAt);
      store().setKind(created.id, 'comment');
      store().updateText(created.id, 'reworded', created);
      store().markUnsent(created.id);
      await vi.waitFor(() => expect(rows.get(created.id)?.revision).toBe(5));
      expect(guards).toEqual([undefined, 1, 2, 3, 4]);
      expect(rows.get(created.id)).toMatchObject({
        text: 'reworded',
        kind: 'comment',
        sent: false,
      });
      expect(store().byFile['a.ts']![0]).toMatchObject({ revision: 5, text: 'reworded' });
      expect(toast.info).not.toHaveBeenCalled();
      expect(toast.offer).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a change made before the agent's when its turn comes after: the person's own writes are passed, the agent's is not", async () => {
    const { rows, guards } = main();
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [...rows.values()] }),
    );
    rows.set('a', cmt({ id: 'a', viewScope: 'pr:github:4', revision: 3 }));
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const store = useCommentsStore.getState;
    const from = store().byFile['a.ts']![0]!;
    store().markSent(['a']);
    await vi.waitFor(() => expect(rows.get('a')!.revision).toBe(4));
    // The agent rewrites it (5), and the store has not heard yet.
    rows.set('a', { ...rows.get('a')!, text: 'theirs', author: 'agent', revision: 5 });
    store().updateText('a', 'mine', from);
    await vi.waitFor(() => expect(guards).toEqual([3, 4]));
    expect(rows.get('a')).toMatchObject({ text: 'theirs', revision: 5 });
  });

  it('is written as it was made, from the version it was made at, though the store holds another task by then', async () => {
    api['diffComments:list'] = vi
      .fn()
      .mockResolvedValueOnce({
        success: true,
        data: [cmt({ id: 'a', viewScope: 'pr:github:4', revision: 1 })],
      })
      .mockResolvedValue({ success: true, data: [] });
    const answers: Array<() => void> = [];
    let version = 1;
    api['diffComments:upsert'] = vi.fn(
      (c: unknown) =>
        new Promise((resolve) =>
          answers.push(() =>
            resolve({ success: true, data: { ...(c as DiffComment), revision: ++version } }),
          ),
        ),
    ) as never;
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().setKind('a', 'comment');
    // Queued behind the first.
    useCommentsStore.getState().markSent(['a']);
    await useCommentsStore.getState().loadForTask('t2');
    answers[0]!();
    await vi.waitFor(() => expect(api['diffComments:upsert']).toHaveBeenCalledTimes(2));
    expect(api['diffComments:upsert']).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'a',
        taskId: 't1',
        kind: 'comment',
        sent: true,
        ifUnchangedSince: 2,
      }),
    );
  });
});

/*
 * A list of a task's rows asked before the person's own write, or answered
 * before main had it, must not take that write back: main answers
 * in the order it was asked, so the reply comes after the store showed the
 * write, without it.
 */
describe('commentsStore: a list in flight and the person’s own writes', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  /** Main's rows, each call held until it is answered, oldest first: a call
   *  acts on the rows as they are when its turn comes, as main does. */
  function main(initial: DiffComment[]) {
    const rows = new Map(initial.map((row) => [row.id, row]));
    const calls: Array<() => void> = [];
    const hold = <T>(run: () => T) => new Promise<T>((resolve) => calls.push(() => resolve(run())));
    api['diffComments:list'] = vi.fn(({ taskId }: { taskId: string }) =>
      hold(() => ({
        success: true,
        data: [...rows.values()].filter((row) => row.taskId === taskId),
      })),
    ) as never;
    // Every write goes through: what is checked here is the order, not the guards.
    api['diffComments:upsert'] = vi.fn((row: DiffComment) =>
      hold(() => {
        const saved = { ...row, revision: (rows.get(row.id)?.revision ?? 0) + 1 };
        rows.set(row.id, saved);
        return { success: true, data: saved };
      }),
    ) as never;
    api['diffComments:delete'] = vi.fn(({ id }: { id: string }) =>
      hold(() => {
        rows.delete(id);
        return { success: true };
      }),
    ) as never;
    /** Answer the oldest call held. */
    const answer = () => calls.shift()!();
    /** Answer every call held, and the ones they lead to. */
    const settle = async () => {
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 0));
        if (calls.length === 0) return;
        answer();
      }
    };
    return { rows, answer, settle };
  }

  async function loaded(initial: DiffComment[]) {
    const sim = main(initial);
    const useCommentsStore = await freshStore();
    const loading = useCommentsStore.getState().loadForTask('t1');
    sim.answer();
    await loading;
    return { ...sim, store: useCommentsStore.getState };
  }
  const ids = (store: () => { byFile: Record<string, DiffComment[]> }) =>
    (store().byFile['a.ts'] ?? []).map((c) => c.id);

  /** Let the replies answered so far land. */
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('a comment added while a list is in flight stays, and the reload ends once the list asked again is in', async () => {
    const { store, answer, settle, rows } = await loaded([cmt({ id: 'a' })]);
    // An agent's draft: main says the task changed, the store asks again.
    rows.set('agent', cmt({ id: 'agent', startLine: 9 }));
    let atEnd: string[] | undefined;
    const reloading = store()
      .reload()
      .then(() => (atEnd = ids(store)));
    const added = store().addComment({
      filePath: 'a.ts',
      startLine: 5,
      endLine: 5,
      text: 'mine',
      viewScope: 'live',
    })!;
    // The list was asked first: it is answered without the new comment.
    answer();
    await tick();
    expect(ids(store)).toEqual(['a', added.id]);
    expect(atEnd).toBeUndefined();
    await settle();
    await reloading;
    expect(atEnd).toEqual(['a', added.id, 'agent']);
    expect(store().byFile['a.ts']![1]).toMatchObject({ text: 'mine', revision: 1 });
  });

  it('a comment removed while a list is in flight stays gone', async () => {
    const { store, answer, settle, rows } = await loaded([cmt({ id: 'a' }), cmt({ id: 'b' })]);
    const reloading = store().reload();
    store().remove('a');
    answer();
    await tick();
    expect(ids(store)).toEqual(['b']);
    await settle();
    await reloading;
    expect(rows.has('a')).toBe(false);
    expect(ids(store)).toEqual(['b']);
  });

  it('new text written while a list is in flight stays', async () => {
    const { store, answer, settle } = await loaded([cmt({ id: 'a', text: 'hello' })]);
    const from = store().byFile['a.ts']![0]!;
    const reloading = store().reload();
    store().updateText('a', 'mine', from);
    answer();
    await tick();
    expect(store().byFile['a.ts']![0]!.text).toBe('mine');
    await settle();
    await reloading;
    expect(store().byFile['a.ts']![0]).toMatchObject({ text: 'mine', revision: 2 });
  });

  it('a list asked once main has answered every write is taken as it is', async () => {
    const { store, answer, settle, rows } = await loaded([cmt({ id: 'a' })]);
    store().remove('a');
    await settle();
    // The agent writes a draft; the next list has it.
    rows.set('agent', cmt({ id: 'agent', startLine: 9 }));
    const reloading = store().reload();
    answer();
    await reloading;
    expect(ids(store)).toEqual(['agent']);
  });

  it('a delete the bridge throws at once still counts as answered: the next list is taken', async () => {
    const { store, answer, rows } = await loaded([cmt({ id: 'a' }), cmt({ id: 'b' })]);
    api['diffComments:delete'] = vi.fn(() => {
      throw new Error('bridge gone');
    }) as never;
    store().remove('a');
    await tick();
    rows.set('agent', cmt({ id: 'agent', startLine: 9 }));
    const reloading = store().reload();
    answer();
    await reloading;
    // Main still has `a` (the delete never reached it), and the agent's draft.
    expect(ids(store)).toEqual(['a', 'b', 'agent']);
  });

  it('holding a task whose dropped list waits to be asked again sends no other list', async () => {
    const sim = main([cmt({ id: 'a' })]);
    const useCommentsStore = await freshStore();
    const store = useCommentsStore.getState;
    const loading = store().loadForTask('t1');
    store().addComment({
      filePath: 'a.ts',
      startLine: 5,
      endLine: 5,
      text: 'x',
      viewScope: 'live',
    });
    // The first list lands before the comment's write: dropped, to be asked again.
    sim.answer();
    await tick();
    store().holdTasks(['t1']);
    store().holdTasks(['t1']);
    expect(api['diffComments:list']).toHaveBeenCalledTimes(1);
    await sim.settle();
    await loading;
    expect(api['diffComments:list']).toHaveBeenCalledTimes(2);
    expect(store().isReady).toBe(true);
    expect(ids(store)).toHaveLength(2);
  });
});
