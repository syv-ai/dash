import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { DiffComment } from '@shared/types';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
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
    api.diffCommentsList = vi.fn(() =>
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
    expect(api.diffCommentsUpsert).toHaveBeenCalledTimes(1);
  });

  it('mutators no-op when taskId is null (disabled)', async () => {
    const useCommentsStore = await freshStore();
    // never loadForTask → taskId null
    const created = useCommentsStore
      .getState()
      .addComment({ filePath: 'a.ts', startLine: 1, endLine: 1, text: 'x', viewScope: 'live' });
    expect(created).toBeNull();
    expect(useCommentsStore.getState().disabled).toBe(true);
    expect(api.diffCommentsUpsert).not.toHaveBeenCalled();
  });

  it('markSent flips sent and persists sent=true for each id', async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a' })] }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().markSent(['a']);
    expect(useCommentsStore.getState().byFile['a.ts']![0]!.sent).toBe(true);
    expect(api.diffCommentsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a', sent: true }),
    );
  });

  it('remove deletes locally and via IPC', async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a' })] }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().remove('a');
    expect(useCommentsStore.getState().byFile['a.ts']).toBeUndefined();
    expect(api.diffCommentsDelete).toHaveBeenCalledWith({ id: 'a' });
  });

  it('clearSent removes only sent comments and deletes each via IPC', async () => {
    api.diffCommentsList = vi.fn(() =>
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
    expect(api.diffCommentsDelete).toHaveBeenCalledWith({ id: 'a' });
    expect(api.diffCommentsDelete).toHaveBeenCalledWith({ id: 'c' });
    expect(api.diffCommentsDelete).toHaveBeenCalledTimes(2);
  });

  it('clearSent(scope) only clears sent comments in that scope', async () => {
    api.diffCommentsList = vi.fn(() =>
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
    expect(api.diffCommentsDelete).toHaveBeenCalledWith({ id: 'b' });
    expect(api.diffCommentsDelete).toHaveBeenCalledTimes(1);
  });

  it('clearSent never deletes a PR comment, which still goes to the PR', async () => {
    api.diffCommentsList = vi.fn(() =>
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
    expect(api.diffCommentsDelete).toHaveBeenCalledTimes(1);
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
      expect(api.diffCommentsUpsert).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: note.id, kind: 'comment' }),
      ),
    );
  });

  it('moveRanges holds the new lines at once and saves them once, after the last move', async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a', startLine: 1, endLine: 1 })] }),
    );
    const useCommentsStore = await freshStore();
    const { RANGE_SAVE_MS } = await import('../commentsStore');
    await useCommentsStore.getState().loadForTask('t1');
    vi.useFakeTimers();
    try {
      // A line typed above it, then another.
      useCommentsStore.getState().moveRanges('a.ts', [{ id: 'a', startLine: 2, endLine: 2 }]);
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.startLine).toBe(2);
      vi.advanceTimersByTime(RANGE_SAVE_MS - 1);
      useCommentsStore.getState().moveRanges('a.ts', [{ id: 'a', startLine: 3, endLine: 3 }]);
      vi.advanceTimersByTime(RANGE_SAVE_MS - 1);
      expect(api.diffCommentsUpsert).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(api.diffCommentsUpsert).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'a', startLine: 3, endLine: 3 }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('a reload keeps the lines a comment moved to while main has not heard of the move', async () => {
    // Main still lists the row where it was: the move is not saved yet.
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: [cmt({ id: 'a', startLine: 10, endLine: 10 }), cmt({ id: 'b', startLine: 20 })],
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().moveRanges('a.ts', [{ id: 'a', startLine: 15, endLine: 15 }]);
    await useCommentsStore.getState().reload();
    expect(useCommentsStore.getState().byFile['a.ts']![0]).toMatchObject({
      id: 'a',
      startLine: 15,
    });
    // Main moved the other one (an agent did): its lines are main's.
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: [
          cmt({ id: 'a', startLine: 10, endLine: 10 }),
          cmt({ id: 'b', startLine: 30, endLine: 30, updatedAt: 'v2' }),
        ],
      }),
    );
    await useCommentsStore.getState().reload();
    expect(useCommentsStore.getState().byFile['a.ts']!.map((c) => [c.id, c.startLine])).toEqual([
      ['a', 15],
      ['b', 30],
    ]);
    // And the move is saved as it stands.
    await vi.waitFor(() =>
      expect(api.diffCommentsUpsert).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'a', startLine: 15 }),
      ),
    );
  });

  it('switching task saves the lines moved in the one left', async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a', startLine: 1, endLine: 1 })] }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().moveRanges('a.ts', [{ id: 'a', startLine: 4, endLine: 4 }]);
    void useCommentsStore.getState().loadForTask('t2');
    expect(api.diffCommentsUpsert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'a', taskId: 't1', startLine: 4 }),
    );
  });

  it("reloads in place when main says the loaded task's comments changed", async () => {
    api.diffCommentsList = vi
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
    expect(api.diffCommentsList).toHaveBeenCalledTimes(1);

    fire({ taskId: 't1' });
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']!.map((c) => c.id)).toEqual(['a', 'agent']),
    );
    stop();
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
    expect(api.diffCommentsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ replyTo: 'T_1' }),
    );
  });

  it("takes main's answer on who owns a draft after its text is edited", async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [{ ...cmt({ id: 'a' }), author: 'agent' }] }),
    );
    api.diffCommentsUpsert = vi.fn((c: unknown) =>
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
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a' })] }),
    );
    api.diffCommentsUpsert = vi.fn((c: unknown) =>
      Promise.resolve({ success: true, data: { ...(c as DiffComment), updatedAt: 'v-main' } }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().markSent(['a']);
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.updatedAt).toBe('v-main'),
    );
  });

  it("saves an edit only if the agent hasn't changed the draft since it began", async () => {
    const theirs = cmt({ id: 'a', text: 'theirs', updatedAt: 'v2' });
    api.diffCommentsList = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [cmt({ id: 'a' })] })
      .mockResolvedValue({ success: true, data: [theirs] });
    api.diffCommentsUpsert = vi.fn(() =>
      Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: theirs }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const from = useCommentsStore.getState().byFile['a.ts']![0]!;
    useCommentsStore.getState().updateText('a', 'mine', from);
    expect(api.diffCommentsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'mine', ifUnchangedSince: from.updatedAt }),
    );
    // Refused: the store shows the agent's version again.
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.text).toBe('theirs'),
    );
  });

  it("doesn't save a range that didn't move, and guards one that did", async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a', startLine: 1, endLine: 2 })] }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().moveRanges('a.ts', [{ id: 'a', startLine: 1, endLine: 2 }]);
    useCommentsStore.getState().moveRanges('a.ts', [{ id: 'a', startLine: 3, endLine: 4 }]);
    await vi.waitFor(() => expect(api.diffCommentsUpsert).toHaveBeenCalled());
    expect(api.diffCommentsUpsert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ startLine: 3, ifUnchangedSince: '2026-01-01T00:00:00Z' }),
    );
  });

  it('builds a change on the row as it is, and drops it if the agent changed the row first', async () => {
    const theirs = cmt({ id: 'a', text: 'theirs', updatedAt: 'v2' });
    api.diffCommentsList = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [cmt({ id: 'a', viewScope: 'pr:github:4' })] })
      .mockResolvedValue({ success: true, data: [theirs] });
    api.diffCommentsUpsert = vi.fn(() =>
      Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: theirs }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().setKind('a', 'comment');
    expect(api.diffCommentsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'comment', ifUnchangedSince: '2026-01-01T00:00:00Z' }),
    );
    await vi.waitFor(() =>
      expect(useCommentsStore.getState().byFile['a.ts']![0]!.text).toBe('theirs'),
    );
  });

  it("doesn't drop an edit of a draft the agent deleted meanwhile", async () => {
    api.diffCommentsList = vi.fn(() => Promise.resolve({ success: true, data: [] }));
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    useCommentsStore.getState().updateText('a', 'mine', cmt({ id: 'a' }));
    // Nothing is written behind the person's back; they choose (restore or discard).
    expect(api.diffCommentsUpsert).not.toHaveBeenCalled();
    expect(api.diffCommentsList).toHaveBeenCalledTimes(2);
  });

  it("doesn't take the person's own change during an edit for the agent's", async () => {
    api.diffCommentsList = vi.fn(() =>
      Promise.resolve({ success: true, data: [cmt({ id: 'a', updatedAt: 'v1' })] }),
    );
    let version = 1;
    api.diffCommentsUpsert = vi.fn((c: unknown) =>
      Promise.resolve({
        success: true,
        data: { ...(c as DiffComment), updatedAt: `v${++version}` },
      }),
    );
    const useCommentsStore = await freshStore();
    await useCommentsStore.getState().loadForTask('t1');
    const from = useCommentsStore.getState().byFile['a.ts']![0]!;
    // While the edit box is open, the person promotes the draft (v1 → v2).
    useCommentsStore.getState().setKind('a', 'comment');
    useCommentsStore.getState().updateText('a', 'mine', from);
    await vi.waitFor(() =>
      expect(api.diffCommentsUpsert).toHaveBeenLastCalledWith(
        expect.objectContaining({ text: 'mine', ifUnchangedSince: 'v2' }),
      ),
    );
  });
});
