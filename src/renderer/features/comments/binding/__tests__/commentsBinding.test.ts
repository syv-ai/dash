import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { DiffComment } from '@shared/diffComments';
import { EditorController, type EditorView, type PaneSurface } from '@renderer/features/editor';
import {
  FakeDiffEditor,
  FakeLineModel,
  fakeMonaco,
} from '@renderer/features/editor/__tests__/helpers/fakeEditor';
import { fakePage } from '@renderer/features/editor/__tests__/helpers/fakePage';
import { textModelMonaco } from '@renderer/features/editor/__tests__/helpers/textModels';
import { toast } from '@renderer/platform';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useCommentsStore } from '../../commentsStore';
import { createCommentsBinding } from '../commentsBinding';
import { afterDiscard, trackRanges, workingRanges } from '../rangeTracker';
import { notesOnScreen } from '../../notesOnScreen';

/*
 * A pane's comments on a recording Monaco widget: what the binding draws on
 * it for what the store holds, and what it leaves behind.
 */

const WORKING = { kind: 'working' } as EditorView;
const PR = { kind: 'pr', provider: 'github', number: 4 } as EditorView;
const PR_SCOPE = 'pr:github:4';

const comment = (id: string, startLine: number, over: Partial<DiffComment> = {}) =>
  ({
    id,
    taskId: 't1',
    filePath: 'a.ts',
    startLine,
    endLine: startLine,
    text: `note ${id}`,
    sent: false,
    viewScope: 'live',
    side: 'RIGHT',
    replyTo: null,
    commit: null,
    author: 'user',
    kind: 'note',
    createdAt: '',
    revision: 1,
    updatedAt: '',
    ...over,
  }) as DiffComment;

/** The store shows t1, with these comments of it. */
const store = (byFile: Record<string, DiffComment[]>) =>
  useCommentsStore.setState((s) => ({
    taskId: 't1',
    disabled: false,
    isReady: true,
    byFile,
    byTask: { ...s.byTask, t1: byFile },
  }));
/** The store holds these comments of another task. */
const storeOf = (taskId: string, byFile: Record<string, DiffComment[]>) =>
  useCommentsStore.setState((s) => ({ byTask: { ...s.byTask, [taskId]: byFile } }));

const BUFFER = 'file:///w/a.ts';

/** The working files open, as the boot module follows the editor's registry
 *  and the task list: the folder of each of `tasks` is /w. */
const dirty = new Set<string>();
let tasks = ['t1'];
const ranges = workingRanges({
  ownersOf: (uri) =>
    uri.startsWith('file:///w/')
      ? tasks.map((taskId) => ({ taskId, filePath: uri.slice('file:///w/'.length) }))
      : [],
  isDirty: (uri) => dirty.has(uri),
});
/** The tasks working in /w are these now. */
function inFolder(...taskIds: string[]): void {
  tasks = taskIds;
  ranges.retask();
}
const opened: FakeLineModel[] = [];
/** A working file's model opens: its comments are tracked from here on. */
function open(model = new FakeLineModel(40)): FakeLineModel {
  if (!opened.includes(model)) {
    opened.push(model);
    ranges.opened(model as never);
  }
  return model;
}
function close(model: FakeLineModel): void {
  opened.splice(opened.indexOf(model), 1);
  ranges.closed(model as never);
}

/** A pane on `model`: its own widget, the file's model shared or its own.
 *  A working file's model is open before a pane shows it. */
function mount(over: Partial<PaneSurface> = {}, model = new FakeLineModel(40)) {
  if (model.uri.toString() === BUFFER) open(model);
  const widget = new FakeDiffEditor();
  widget.setModel({ original: new FakeLineModel(40, 'file:///w/a.ts@base'), modified: model });
  const page = fakePage();
  const binding = createCommentsBinding(page.page);
  const controller = new EditorController<PaneSurface>([binding.extension]);
  let pane = {
    filePath: 'a.ts',
    view: WORKING,
    activeTaskId: 't1',
    isFileLoaded: true,
    loadId: 1,
    revealCommentId: null,
    onClearReveal: () => {},
    ...over,
  } as PaneSurface;
  controller.bind(widget.asMonaco, fakeMonaco);
  controller.update(pane);
  return {
    widget,
    model,
    page,
    binding,
    controller,
    update: (next: Partial<PaneSurface>) => controller.update((pane = { ...pane, ...next })),
    /** The rows carrying a comment's rule beside the line numbers. */
    rules: () =>
      widget.modified
        .decorations()
        .filter((d) => d.options.linesDecorationsClassName)
        .map((d) => [d.range.startLineNumber, d.options.linesDecorationsClassName]),
  };
}

const cancelFrame = vi.fn();

let api: ReturnType<typeof makeElectronApiMock>;
const line = (n: number) => ({ startLine: n, endLine: n });
/** The editor saves the buffer as it is now. */
const save = () => {
  useCommentsStore.getState().stageMoves(BUFFER);
  return useCommentsStore.getState().saveMoves(BUFFER);
};
/** The buffer's unsaved edits are given up. */
const discard = () =>
  new Promise<void>((done) =>
    afterDiscard(BUFFER, (placed) => done(useCommentsStore.getState().dropMoves(BUFFER, placed))),
  );

beforeEach(() => {
  installWindow((api = makeElectronApiMock()));
  // Main moves what it is asked to, and answers with the rows left.
  api['diffComments:move'] = vi.fn(
    ({ moves }: { moves: Array<{ id: string; to: { startLine: number } | null }> }) =>
      Promise.resolve({
        success: true,
        data: moves.flatMap((m) => (m.to ? [comment(m.id, m.to.startLine)] : [])),
      }),
  ) as never;
  vi.stubGlobal('requestAnimationFrame', () => 7);
  vi.stubGlobal('cancelAnimationFrame', cancelFrame);
  cancelFrame.mockClear();
  tasks = ['t1'];
  useCommentsStore.setState({ byTask: {} });
  store({});
});
afterEach(async () => {
  for (const model of [...opened]) close(model);
  dirty.clear();
  // No test leaves its unsaved moves to the next.
  await useCommentsStore.getState().dropMoves(BUFFER);
  vi.unstubAllGlobals();
  resetWindow();
});

/** A pane's comments at their live lines, as `[start, end]`. */
const shown = (pane: { binding: { live: { get(): DiffComment[] } } }) =>
  pane.binding.live.get().map((c) => [c.startLine, c.endLine]);
/** Where a working file's tracker has `taskId`'s notes now, whether or not a
 *  pane shows them. */
const carried = (model: object, taskId = 't1') => {
  const tracker = trackRanges(model as never, { taskId, filePath: 'a.ts', scope: 'live' });
  const lines = tracker.live.get().map((c) => [c.startLine, c.endLine]);
  tracker.release();
  return lines;
};

const linesInStore = (id: string) => {
  const c = Object.values(useCommentsStore.getState().byFile)
    .flat()
    .find((c) => c.id === id);
  return c ? [c.startLine, c.endLine] : null;
};

describe('a pane’s comments on its widget', () => {
  it('live comments equal the stored comments for the file', () => {
    store({
      'a.ts': [comment('c1', 3), comment('c2', 9, { endLine: 11, kind: 'comment' })],
      'b.ts': [comment('c3', 5, { filePath: 'b.ts' })],
    });
    const pane = mount();
    expect(shown(pane)).toEqual([
      [3, 3],
      [9, 11],
    ]);
    expect(pane.binding.live.get().map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(pane.rules()).toEqual([
      [3, 'monaco-comment-rule-note'],
      [9, 'monaco-comment-rule-comment'],
    ]);
  });

  it('shows only the view’s scope, and never a reply draft', () => {
    store({
      'a.ts': [
        comment('live', 3),
        comment('old', 4, { viewScope: 'commit:abc' }),
        comment('reply', 5, { replyTo: 'thread-1' }),
      ],
    });
    expect(
      mount()
        .binding.live.get()
        .map((c) => c.id),
    ).toEqual(['live']);
  });

  it('a comment added to the store adds one live comment', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    const first = pane.binding.live.get()[0];
    store({ 'a.ts': [comment('c1', 3), comment('c2', 7)] });
    expect(shown(pane)).toEqual([
      [3, 3],
      [7, 7],
    ]);
    // The one already there is the same.
    expect(pane.binding.live.get()[0]).toBe(first);
  });

  it('a comment removed from the store goes from the live ones', () => {
    store({ 'a.ts': [comment('c1', 3), comment('c2', 7)] });
    const pane = mount();
    store({ 'a.ts': [comment('c2', 7)] });
    expect(shown(pane)).toEqual([[7, 7]]);
    expect(pane.rules()).toEqual([[7, 'monaco-comment-rule-note']]);
  });

  it('an edit in the store reaches the live comment without moving it', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.model.insertLines(1, 2);
    store({ 'a.ts': [comment('c1', 5, { text: 'edited', sent: true })] });
    expect(pane.binding.live.get()[0]).toMatchObject({ text: 'edited', sent: true });
    expect(shown(pane)).toEqual([[5, 5]]);
  });

  it('a comment past the end of a short file sits on its last line, and is not placed again with each change', () => {
    store({ 'a.ts': [comment('c1', 99)] });
    const pane = mount();
    expect(shown(pane)).toEqual([[40, 40]]);
    const first = pane.binding.live.get()[0];
    store({ 'a.ts': [comment('c1', 99), comment('c2', 7)] });
    expect(pane.binding.live.get().find((c) => c.id === 'c1')).toBe(first);
  });

  it('in a PR’s view comments are anchored: an edit of the file moves and deletes none, and one the agent moved moves here', () => {
    store({ 'a.ts': [comment('c1', 3, { viewScope: PR_SCOPE })] });
    // The PR's live view: the model is the working file.
    const pane = mount({ view: PR });
    pane.model.insertLines(1, 2);
    expect(shown(pane)).toEqual([[3, 3]]);
    pane.model.deleteLines(2, 6);
    expect(shown(pane)).toEqual([[3, 3]]);
    expect(linesInStore('c1')).toEqual([3, 3]);
    store({ 'a.ts': [comment('c1', 9, { endLine: 10, viewScope: PR_SCOPE })] });
    expect(shown(pane)).toEqual([[9, 10]]);
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('draws nothing while the file loads, and the file’s comments again after', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.update({ isFileLoaded: false });
    expect(pane.binding.live.get()).toEqual([]);
    expect(pane.rules()).toEqual([]);
    pane.update({ isFileLoaded: true });
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['c1', 3]]);
  });

  it('a PR’s drafts are tracked only while a pane shows them', () => {
    store({ 'a.ts': [comment('c1', 3, { viewScope: PR_SCOPE })] });
    const pane = mount({ view: PR });
    // The working file's own tracker, and the PR's beside it.
    expect(pane.model.listening).toBe(2);
    pane.update({ isFileLoaded: false });
    expect(pane.model.listening).toBe(1);
    pane.update({ isFileLoaded: true });
    expect(pane.model.listening).toBe(2);
    expect(shown(pane)).toEqual([[3, 3]]);
  });

  it('holds nothing for another task’s folder', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    expect(mount({ activeTaskId: null }).binding.live.get()).toEqual([]);
  });

  it('typing that moves a comment republishes it at its new lines, and tells the store at once', () => {
    store({ 'a.ts': [comment('c1', 3), comment('c2', 1)] });
    const pane = mount();
    pane.model.insertLines(2, 1);
    expect(pane.binding.live.get().find((c) => c.id === 'c1')).toMatchObject({
      startLine: 4,
      endLine: 4,
    });
    expect(pane.rules()).toContainEqual([4, 'monaco-comment-rule-note']);
    expect(linesInStore('c1')).toEqual([4, 4]);
    // The one above the edit stays, in the store too.
    expect(linesInStore('c2')).toEqual([1, 1]);
  });

  it('an edit that deletes a comment’s whole block hides the comment, and undoing it brings the comment back', () => {
    store({ 'a.ts': [comment('c1', 3, { endLine: 4 }), comment('c2', 9)] });
    const pane = mount();
    pane.model.deleteLines(2, 5);
    expect(linesInStore('c1')).toBeNull();
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['c2', 5]]);
    // Hidden, not deleted: nothing went to main.
    expect(api['diffComments:delete']).not.toHaveBeenCalled();

    pane.model.undo();
    expect(shown(pane).sort()).toEqual([
      [3, 4],
      [9, 9],
    ]);
    expect(linesInStore('c1')).toEqual([3, 4]);
  });

  it('an undo to another version than the one before the edit leaves the comment hidden', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.model.deleteLines(3, 3);
    pane.model.insertLines(1, 1);
    pane.model.undo();
    expect(pane.binding.live.get()).toEqual([]);
    pane.model.undo();
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['c1', 3]]);
  });

  it('a note moved from outside after an edit is moved by the undo from where it was moved to, not put back', async () => {
    store({ 'a.ts': [comment('c1', 5)] });
    const model = open();
    // Below the note: it stays, and the version before is remembered with it there.
    model.insertLines(10, 2);
    // An agent moves it (dashctl), and the store reads main's rows again.
    api['diffComments:list'] = vi.fn(() =>
      Promise.resolve({ success: true, data: [comment('c1', 20, { revision: 2 })] }),
    ) as never;
    await useCommentsStore.getState().reload('t1');
    expect(carried(model)).toEqual([[20, 20]]);

    // The undo takes the two lines above it out again.
    model.undo();
    expect(carried(model)).toEqual([[18, 18]]);
    expect(linesInStore('c1')).toEqual([18, 18]);
  });

  it('the save writes what typing and deleting did in one move, and nothing before it', async () => {
    store({ 'a.ts': [comment('c1', 3), comment('c2', 9), comment('c3', 20)] });
    const pane = mount();
    pane.model.insertLines(1, 2);
    pane.model.insertLines(1, 1);
    pane.model.deleteLines(12, 12);
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:upsert']).not.toHaveBeenCalled();
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      moves: [
        { id: 'c1', from: line(3), to: line(6) },
        { id: 'c2', from: line(9), to: null },
        { id: 'c3', from: line(20), to: line(22) },
      ],
    });
  });

  it('giving the edits up puts each comment back on the lines main has it at', async () => {
    store({ 'a.ts': [comment('c1', 3), comment('c2', 9)] });
    const pane = mount();
    pane.model.insertLines(1, 5);
    pane.model.deleteLines(14, 14);
    await discard();
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([
      ['c1', 3],
      ['c2', 9],
    ]);
  });

  it('an undo back to the saved text puts each comment on its saved lines, though the editor says so before the undo is seen here', async () => {
    store({ 'a.ts': [comment('c1', 5), comment('c2', 20)] });
    const model = new FakeLineModel(40);
    // The editor's registry hears of an edit first: it was on the model first.
    const dropped: Array<Promise<void>> = [];
    model.onDidChangeContent(() => {
      if (model.getAlternativeVersionId() === 1) dropped.push(discard());
    });
    const pane = mount({}, model);
    // Five lines typed above both, then taken back: the undo deletes lines
    // 3 to 7, where c1 is by then back on line 5.
    model.insertLines(3, 5);
    model.undo();
    expect(dropped).toHaveLength(1);
    await dropped[0];
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([
      ['c1', 5],
      ['c2', 20],
    ]);
    expect(linesInStore('c1')).toEqual([5, 5]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
  });

  it('a file loaded again anchors its comments from the store, where typing left them', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.model.insertLines(1, 5);
    // The load swaps the whole text, which says nothing of where lines went.
    pane.model.replaceAll(40);
    expect(shown(pane)).toEqual([[8, 8]]);
    expect(linesInStore('c1')).toEqual([8, 8]);
  });

  it('reveals a comment asked for from outside once it lives here, then clears the ask', () => {
    const onClearReveal = vi.fn();
    const pane = mount({ revealCommentId: 'c1', onClearReveal });
    expect(onClearReveal).not.toHaveBeenCalled();
    store({ 'a.ts': [comment('c1', 3)] });
    expect(pane.widget.modified.calls.map((c) => c[0])).toEqual([
      'revealRangeInCenter',
      'setSelection',
      'focus',
    ]);
    expect(onClearReveal).toHaveBeenCalledTimes(1);
    expect(pane.binding.menu.get()).toBeNull();
  });

  it('opens the menu of a comment Go to… showed, once it is revealed', () => {
    const show = vi.fn();
    const stop = notesOnScreen.offer(() => ({ taskId: 't1', scope: 'live', show }));
    onTestFinished(stop);
    store({ 'a.ts': [comment('c1', 3)] });
    notesOnScreen.open(notesOnScreen.list()[0]!.note);
    const pane = mount({ revealCommentId: 'c1' });
    expect(pane.binding.menu.get()).toBe('c1');
    pane.binding.menu.set(null);
    pane.update({ revealCommentId: 'c1' });
    expect(pane.binding.menu.get()).toBeNull();
  });
});

describe('the composer', () => {
  const press = (line: number, type = 3) => ({
    event: { browserEvent: { button: 0, ctrlKey: false } },
    target: { type, position: { lineNumber: line } },
  });

  it('opens on the line a press in the gutter names, its rows tinted', () => {
    const pane = mount();
    pane.widget.modified.fire('mouseDown', press(4));
    expect(pane.binding.composer.get()).toMatchObject({
      range: { start: 4, end: 4 },
      dragging: true,
    });
    expect(
      pane.widget.modified
        .decorations()
        .filter((d) => d.options.className === 'monaco-select-line'),
    ).toHaveLength(1);
  });

  it('ignores a press on the code, and any press where comments are off', () => {
    const pane = mount();
    pane.widget.modified.fire('mouseDown', press(4, 6));
    expect(pane.binding.composer.get().range).toBeNull();
    const off = mount({ activeTaskId: null });
    off.widget.modified.fire('mouseDown', press(4));
    expect(off.binding.composer.get().range).toBeNull();
  });

  it('adds what it holds to the store as the view’s kind, and closes', () => {
    const real = useCommentsStore.getState().addComment;
    const addComment = vi.fn(() => comment('new', 4));
    useCommentsStore.setState({ addComment });
    onTestFinished(() => useCommentsStore.setState({ addComment: real }));
    const pane = mount();
    pane.binding.compose({ start: 4, end: 6 });
    expect(pane.binding.submit('hello', { kind: 'comment', commit: 'abc' })).toBe('new');
    expect(addComment).toHaveBeenCalledExactlyOnceWith({
      filePath: 'a.ts',
      startLine: 4,
      endLine: 6,
      text: 'hello',
      viewScope: 'live',
      kind: 'comment',
      commit: 'abc',
      unsavedIn: undefined,
    });
    expect(pane.binding.composer.get().range).toBeNull();
  });

  it('a comment written on unsaved text is on the file’s lines once the edits are given up, and main is told', async () => {
    store({});
    const pane = mount();
    // Two lines typed at the top, then a comment on what is line 3 of the file.
    pane.model.insertLines(1, 2);
    dirty.add(BUFFER);
    pane.binding.compose({ start: 5, end: 5 });
    const id = pane.binding.submit('on unsaved text', { kind: 'note', commit: null })!;
    expect(shown(pane)).toEqual([[5, 5]]);
    pane.model.undo();
    await discard();
    expect(linesInStore(id)).toEqual([3, 3]);
    expect(pane.binding.live.get().map((c) => c.startLine)).toEqual([3]);
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      moves: [{ id, from: line(5), to: line(3) }],
    });
  });

  it('written on unsaved text and saved with it, it has nothing to move', async () => {
    const pane = mount();
    pane.model.insertLines(1, 2);
    dirty.add(BUFFER);
    pane.binding.compose({ start: 5, end: 5 });
    const id = pane.binding.submit('on unsaved text', { kind: 'note', commit: null })!;
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(linesInStore(id)).toEqual([5, 5]);
  });

  it('an edit submitted after the comment’s lines were deleted is kept with the hidden comment: no one is told it was deleted, and an undo shows it reworded', async () => {
    const offer = vi.spyOn(toast, 'offer');
    store({ 'a.ts': [comment('c1', 3, { revision: 4 })] });
    const pane = mount();
    pane.binding.beginEdit(pane.binding.live.get()[0]!);
    pane.model.deleteLines(2, 5);
    expect(pane.binding.live.get()).toEqual([]);
    pane.binding.submit('better', { kind: 'note', commit: null });
    expect(api['diffComments:upsert']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'c1', text: 'better', ifUnchangedSince: 4 }),
    );
    expect(offer).not.toHaveBeenCalled();
    expect(pane.binding.live.get()).toEqual([]);

    pane.model.undo();
    expect(pane.binding.live.get()[0]).toMatchObject({ id: 'c1', startLine: 3, text: 'better' });
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('saves an edit over the comment as it was when the edit began', () => {
    const real = useCommentsStore.getState().updateText;
    const updateText = vi.fn();
    useCommentsStore.setState({ updateText });
    onTestFinished(() => useCommentsStore.setState({ updateText: real }));
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.binding.beginEdit(pane.binding.live.get()[0]!);
    expect(pane.binding.composer.get()).toMatchObject({
      range: { start: 3, end: 3 },
      text: 'note c1',
    });
    pane.binding.submit('better', { kind: 'note', commit: null });
    expect(updateText).toHaveBeenCalledExactlyOnceWith('c1', 'better', comment('c1', 3));
  });

  it('follows a drag from the gutter across the window, until the button lets go', () => {
    const pane = mount();
    pane.widget.modified.fire('mouseDown', press(4));
    pane.widget.modified.pointerLine = 7;
    pane.page.point('mousemove');
    expect(pane.binding.composer.get()).toMatchObject({
      range: { start: 4, end: 7 },
      dragging: true,
    });
    pane.page.point('mouseup');
    expect(pane.binding.composer.get()).toMatchObject({
      range: { start: 4, end: 7 },
      dragging: false,
    });
    // No drag under way: the pointer moves nothing.
    pane.widget.modified.pointerLine = 12;
    pane.page.point('mousemove');
    expect(pane.binding.composer.get().range).toEqual({ start: 4, end: 7 });
  });

  it('keeps what is being typed when the file loads again, unless its lines are gone', () => {
    const pane = mount();
    pane.binding.compose({ start: 30, end: 31 });
    // An agent wrote the file: a fresh load of it.
    pane.update({ loadId: 2 });
    expect(pane.binding.composer.get().range).toEqual({ start: 30, end: 31 });
    pane.model.replaceAll(20);
    pane.update({ loadId: 3 });
    expect(pane.binding.composer.get().range).toBeNull();
  });

  it('closes with its file, and with its view', () => {
    const pane = mount();
    pane.binding.compose({ start: 4, end: 4 });
    pane.update({ filePath: 'b.ts', isFileLoaded: false });
    expect(pane.binding.composer.get().range).toBeNull();
    pane.update({ isFileLoaded: true });
    pane.binding.compose({ start: 4, end: 4 });
    pane.update({ view: PR });
    expect(pane.binding.composer.get().range).toBeNull();
  });

  it('closes when the pane gets another widget', () => {
    const pane = mount();
    pane.binding.compose({ start: 4, end: 4 });
    const next = new FakeDiffEditor();
    next.setModel({ original: new FakeLineModel(40, 'file:///w/a.ts@base'), modified: pane.model });
    pane.controller.bind(next.asMonaco, fakeMonaco);
    pane.update({});
    expect(pane.binding.composer.get().range).toBeNull();
  });
});

describe('⌘. and the note steps', () => {
  /** The cursor on `start`..`end`, as Monaco's selection holds it. */
  const select = (pane: ReturnType<typeof mount>, start: number, end = start, endColumn = 4) => {
    pane.widget.modified.selection = {
      startLineNumber: start,
      endLineNumber: end,
      endColumn,
    };
    pane.widget.modified.position = { lineNumber: end, column: endColumn };
  };

  it('opens the composer on the cursor’s lines where no note covers them', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    select(pane, 5, 7);
    pane.binding.noteHere()!();
    expect(pane.binding.composer.get()).toMatchObject({
      range: { start: 5, end: 7 },
      editing: null,
    });
    expect(pane.binding.menu.get()).toBeNull();
  });

  it('opens the menu of the note on those lines instead', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    select(pane, 2, 4, 1);
    pane.binding.noteHere()!();
    expect(pane.binding.menu.get()).toBe('c1');
    expect(pane.binding.composer.get().range).toBeNull();
  });

  it('is inert where comments are off', () => {
    expect(mount({ activeTaskId: null }).binding.noteHere()).toBeUndefined();
  });

  it('with a draft open, fresh or an edit, goes back to it and opens nothing new', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    const focusDraft = vi.fn();
    pane.binding.focusDraftWith(focusDraft);
    pane.binding.compose({ start: 10, end: 10 });
    select(pane, 3);
    pane.binding.noteHere()!();
    expect(pane.binding.composer.get().range).toEqual({ start: 10, end: 10 });
    expect(pane.binding.menu.get()).toBeNull();
    pane.binding.beginEdit(pane.binding.live.get()[0]!);
    select(pane, 20);
    pane.binding.noteHere()!();
    expect(pane.binding.composer.get().editing?.id).toBe('c1');
    expect(focusDraft).toHaveBeenCalledTimes(2);
  });

  it('a cancel or a save gives the keys back to the code', () => {
    const pane = mount();
    pane.binding.compose({ start: 4, end: 4 });
    pane.binding.cancel();
    expect(pane.widget.modified.calls).toContainEqual(['focus']);
  });

  it('steps to the next note in the file, then to the next file’s, wrapping round', () => {
    const onNavigateToComment = vi.fn();
    store({
      'a.ts': [comment('c1', 3), comment('c2', 9)],
      'b.ts': [comment('c3', 2, { filePath: 'b.ts' })],
    });
    const pane = mount({ onNavigateToComment });
    select(pane, 4);
    pane.binding.noteStep(1)!();
    expect(pane.widget.modified.selection).toMatchObject({ startLineNumber: 9 });
    select(pane, 9);
    pane.binding.noteStep(1)!();
    expect(onNavigateToComment).toHaveBeenCalledExactlyOnceWith('live', 'b.ts', 'c3');
    select(pane, 4);
    pane.binding.noteStep(-1)!();
    expect(pane.widget.modified.selection).toMatchObject({ startLineNumber: 3 });
  });

  it('has no step with no notes in the view', () => {
    store({ 'a.ts': [comment('c1', 3, { viewScope: PR_SCOPE })] });
    expect(mount().binding.noteStep(1)).toBeUndefined();
  });
});

describe('a note on the whole file', () => {
  const onFile = (id: string, over: Partial<DiffComment> = {}) =>
    comment(id, 1, { startLine: null, endLine: null, ...over } as Partial<DiffComment>);
  const ids = (pane: ReturnType<typeof mount>) => pane.binding.fileNotes.get().map((c) => c.id);

  it('Note on this file opens the composer on the file, at its top, with no lines tinted', () => {
    const pane = mount();
    pane.binding.noteOnFile()!();
    expect(pane.binding.composer.get()).toMatchObject({ range: 'file', editing: null });
    expect(
      pane.widget.modified
        .decorations()
        .filter((d) => d.options.className === 'monaco-select-line'),
    ).toEqual([]);
  });

  it('is off where comments are, and under the rendered preview', () => {
    expect(mount({ activeTaskId: null }).binding.noteOnFile()).toBeUndefined();
    expect(mount({ previewing: true }).binding.noteOnFile()).toBeUndefined();
  });

  it('with a draft open goes back to it and opens nothing new', () => {
    const pane = mount();
    const focusDraft = vi.fn();
    pane.binding.focusDraftWith(focusDraft);
    pane.binding.compose({ start: 10, end: 10 });
    pane.binding.noteOnFile()!();
    expect(pane.binding.composer.get().range).toEqual({ start: 10, end: 10 });
    expect(focusDraft).toHaveBeenCalledOnce();
  });

  it('saves with no lines and on no head, and closes', () => {
    const real = useCommentsStore.getState().addComment;
    const addComment = vi.fn(() => onFile('new'));
    useCommentsStore.setState({ addComment });
    onTestFinished(() => useCommentsStore.setState({ addComment: real }));
    const pane = mount();
    pane.binding.compose('file');
    expect(pane.binding.submit('split this', { kind: 'comment', commit: 'abc' })).toBe('new');
    expect(addComment).toHaveBeenCalledExactlyOnceWith({
      filePath: 'a.ts',
      startLine: null,
      endLine: null,
      text: 'split this',
      viewScope: 'live',
      kind: 'comment',
      commit: null,
    });
    expect(pane.binding.composer.get().range).toBeNull();
  });

  it('shows the view’s notes on the file apart from those on lines, and no reply', () => {
    store({
      'a.ts': [
        onFile('f1'),
        comment('l1', 1),
        onFile('old', { viewScope: 'commit:abc' }),
        onFile('reply', { replyTo: 'thread-1' }),
      ],
    });
    const pane = mount();
    expect(ids(pane)).toEqual(['f1']);
    expect(pane.binding.live.get().map((c) => c.id)).toEqual(['l1']);
  });

  it('stays on the file when typing deletes line 1, and the save moves nothing of it', async () => {
    store({ 'a.ts': [onFile('f1'), comment('l1', 1)] });
    const pane = mount({}, new FakeLineModel(40, BUFFER));
    pane.model.deleteLines(1, 2);
    expect(ids(pane)).toEqual(['f1']);
    await save();
    const moved = (
      api['diffComments:move'].mock.calls as unknown as Array<[{ moves: { id: string }[] }]>
    ).flatMap(([m]) => m.moves.map((x) => x.id));
    expect(moved).not.toContain('f1');
  });

  it('edits over the note as it was, on the file', () => {
    store({ 'a.ts': [onFile('f1')] });
    const pane = mount();
    pane.binding.beginEdit(pane.binding.fileNotes.get()[0]!);
    expect(pane.binding.composer.get()).toMatchObject({ range: 'file', editing: { id: 'f1' } });
  });

  it('is revealed at the top of the file, the keys on line 1 and nothing selected', () => {
    const onClearReveal = vi.fn();
    const pane = mount({ revealCommentId: 'f1', onClearReveal });
    store({ 'a.ts': [onFile('f1')] });
    expect(pane.widget.modified.calls.map((c) => c[0])).toEqual(['setScrollTop', 'focus']);
    expect(pane.widget.modified.position).toEqual({ lineNumber: 1, column: 1 });
    expect(onClearReveal).toHaveBeenCalledTimes(1);
  });

  it('is a step ahead of the file’s lines', () => {
    store({ 'a.ts': [comment('c1', 3), onFile('f1')] });
    const pane = mount();
    pane.widget.modified.position = { lineNumber: 2, column: 4 };
    pane.binding.noteStep(-1)!();
    expect(pane.widget.modified.calls.map((c) => c[0])).toEqual(['setScrollTop', 'focus']);
    expect(pane.widget.modified.position).toEqual({ lineNumber: 1, column: 1 });
  });
});

describe('two panes on one file', () => {
  const both = () => {
    const model = new FakeLineModel(40);
    return { model, a: mount({}, model) };
  };

  it('track its comments once, on the model: the second pane sees where typing in the first left them', () => {
    store({ 'a.ts': [comment('c1', 10)] });
    const { model, a } = both();
    model.insertLines(2, 5);
    const b = mount({}, model);
    expect(b.binding.live.get()[0]).toMatchObject({ startLine: 15, endLine: 15 });
    // One tracker, read by both.
    expect(b.binding.live.get()[0]).toBe(a.binding.live.get()[0]);
    model.insertLines(1, 1);
    expect(a.binding.live.get()[0]).toMatchObject({ startLine: 16 });
    expect(b.binding.live.get()[0]).toMatchObject({ startLine: 16 });
  });

  it('one leaving leaves the other its comments; the model tracks them until it closes', () => {
    store({ 'a.ts': [comment('c1', 10)] });
    const { model, a } = both();
    const b = mount({}, model);
    model.insertLines(2, 5);
    a.controller.dispose();
    expect(b.binding.live.get()[0]).toMatchObject({ startLine: 15 });
    b.update({ filePath: 'b.ts', isFileLoaded: false });
    // No pane shows it: typing still moves its comments.
    model.insertLines(1, 1);
    expect(carried(model)).toEqual([[16, 16]]);
    expect(linesInStore('c1')).toEqual([16, 16]);
    close(model);
    expect(model.listening).toBe(0);
    expect(linesInStore('c1')).toEqual([16, 16]);
  });

  it('a reload after a write from outside keeps them where they were tracked', () => {
    store({ 'a.ts': [comment('c1', 10)] });
    const { model, a } = both();
    const b = mount({}, model);
    model.insertLines(2, 5);
    model.replaceAll(60);
    for (const pane of [a, b]) {
      pane.update({ loadId: 2 });
      expect(shown(pane)).toEqual([[15, 15]]);
    }
  });
});

describe('a working file’s notes, whatever shows the file', () => {
  const lists = (...rows: DiffComment[]) => {
    api['diffComments:list'] = vi.fn(() => Promise.resolve({ success: true, data: rows }));
  };

  it('an edit of a file no pane shows moves its notes, and the save writes the move', async () => {
    store({ 'a.ts': [comment('c1', 10)] });
    // Open in a background tab: a rename across files edits it there.
    const model = open();
    model.insertLines(1, 2);
    expect(linesInStore('c1')).toEqual([12, 12]);
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      moves: [{ id: 'c1', from: line(10), to: line(12) }],
    });
  });

  it('an edit in the PR’s live view, the only pane on the file, moves the working notes and the save writes the move', async () => {
    store({
      'a.ts': [comment('note', 10), comment('draft', 12, { viewScope: PR_SCOPE, kind: 'comment' })],
    });
    const pr = mount({ view: PR });
    pr.model.insertLines(1, 3);
    expect(linesInStore('note')).toEqual([13, 13]);
    expect(pr.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['draft', 12]]);
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      moves: [{ id: 'note', from: line(10), to: line(13) }],
    });
    // In the working view the note is where the edit left it.
    pr.update({ view: WORKING });
    expect(pr.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['note', 13]]);
  });

  it('a note whose lines were deleted comes back with an undo after the pane showed another file, another view and another task; the save deletes nothing', async () => {
    const rows = [comment('c1', 3), comment('c2', 9)];
    lists(...rows);
    await useCommentsStore.getState().loadForTask('t1');
    const pane = mount();
    pane.model.deleteLines(2, 5);
    expect(pane.binding.live.get().map((c) => c.id)).toEqual(['c2']);

    // Another tab, and back.
    pane.update({ filePath: 'b.ts', isFileLoaded: false });
    pane.update({ filePath: 'a.ts', isFileLoaded: true });
    // The PR's view of the file, and back.
    pane.update({ view: PR });
    pane.update({ view: WORKING });
    // Another task, and back: the store holds nothing while it loads.
    lists();
    const away = useCommentsStore.getState().loadForTask('t2');
    expect(useCommentsStore.getState().isReady).toBe(false);
    await away;
    pane.update({ activeTaskId: 't2' });
    lists(...rows);
    const back = useCommentsStore.getState().loadForTask('t1');
    pane.update({ activeTaskId: 't1' });
    await back;
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['c2', 5]]);

    pane.model.undo();
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([
      ['c2', 9],
      ['c1', 3],
    ]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('a file outside the loaded task’s folder carries none of its notes', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const model = open(new FakeLineModel(40, 'file:///elsewhere/a.ts'));
    expect(carried(model)).toEqual([]);
    model.insertLines(1, 2);
    expect(linesInStore('c1')).toEqual([3, 3]);
  });
});

describe('a PR’s live view beside the working file', () => {
  it('editing the working file moves and hides its notes, and leaves the PR’s drafts where they are', async () => {
    store({
      'a.ts': [
        comment('note', 10),
        comment('gone', 12),
        comment('draft', 12, { viewScope: PR_SCOPE, kind: 'comment' }),
      ],
    });
    const model = new FakeLineModel(40);
    const working = mount({}, model);
    const pr = mount({ view: PR }, model);
    // The lines both `gone` and the draft are on, then three typed at the top.
    model.deleteLines(11, 13);
    model.insertLines(1, 3);
    expect(working.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['note', 13]]);
    expect(pr.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['draft', 12]]);
    expect(linesInStore('draft')).toEqual([12, 12]);
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      moves: [
        { id: 'gone', from: line(12), to: null },
        { id: 'note', from: line(10), to: line(13) },
      ],
    });
  });
});

/*
 * Two tasks working in one folder share the file's buffer: its
 * tracker follows the notes of both, whichever the editor shows, so an edit
 * made for one moves the other's, and an undo reaches what an edit hid.
 */
describe('two tasks in one folder', () => {
  /** Main's rows, by task. */
  let rows: Record<string, DiffComment[]>;
  const theirs = (id: string, startLine: number) => comment(id, startLine, { taskId: 't2' });
  const linesOf = (taskId: string) =>
    (useCommentsStore.getState().byTask[taskId]?.['a.ts'] ?? []).map((c) => [c.id, c.startLine]);
  const show = (taskId: string) => useCommentsStore.getState().loadForTask(taskId);
  /** Both tasks are in /w, the editor shows t1, and the file is open. */
  async function shared(byTask: Record<string, DiffComment[]>) {
    rows = byTask;
    api['diffComments:list'] = vi.fn(({ taskId }: { taskId: string }) =>
      Promise.resolve({ success: true, data: rows[taskId] ?? [] }),
    ) as never;
    useCommentsStore.setState({ byTask: {} });
    inFolder('t1', 't2');
    await show('t1');
    const pane = mount();
    await vi.waitFor(() => expect(useCommentsStore.getState().byTask).toHaveProperty('t2'));
    return pane;
  }

  it('share the file’s model, not its comments: each task’s pane shows its own', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const model = new FakeLineModel(40);
    const mine = mount({}, model);
    const other = mount({ activeTaskId: 't2' }, model);
    expect(mine.binding.live.get().map((c) => c.id)).toEqual(['c1']);
    expect(other.binding.live.get()).toEqual([]);
    storeOf('t2', { 'a.ts': [theirs('c9', 7)] });
    inFolder('t1', 't2');
    expect(mine.binding.live.get().map((c) => c.id)).toEqual(['c1']);
    expect(other.binding.live.get().map((c) => c.id)).toEqual(['c9']);
    // One list for as long as nothing of the model's changed.
    expect(other.binding.live.get()).toBe(other.binding.live.get());
  });

  it('a note one task’s edit hid is back with the undo made while the other task is shown; the other’s save deletes nothing', async () => {
    const pane = await shared({ t1: [comment('c', 3), comment('d', 9)], t2: [theirs('n', 20)] });
    pane.model.deleteLines(2, 5);
    expect(linesOf('t1')).toEqual([['d', 5]]);

    await show('t2');
    pane.update({ activeTaskId: 't2' });
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['n', 16]]);
    pane.model.undo();
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
    expect(linesOf('t1')).toEqual([
      ['c', 3],
      ['d', 9],
    ]);
    expect([carried(pane.model).sort(), carried(pane.model, 't2')]).toEqual([
      [
        [3, 3],
        [9, 9],
      ],
      [[20, 20]],
    ]);
  });

  it('the undo is seen while the switch to the other task is still loading', async () => {
    const pane = await shared({ t1: [comment('c', 3)] });
    pane.model.deleteLines(2, 5);
    expect(linesOf('t1')).toEqual([]);
    // A task not held yet: the store is not ready until its list comes.
    inFolder('t1', 't2', 't3');
    const switching = show('t3');
    expect(useCommentsStore.getState().isReady).toBe(false);
    pane.model.undo();
    pane.model.insertLines(1, 2);
    await switching;
    expect(linesOf('t1')).toEqual([['c', 5]]);
    await save();
    expect(api['diffComments:move']).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      moves: [{ id: 'c', from: line(3), to: line(5) }],
    });
  });

  it('the other task’s notes are where the first one’s unsaved edits left their text; deleting the lines the first typed deletes none of them', async () => {
    const pane = await shared({ t1: [], t2: [theirs('n', 2)] });
    // t1 types three lines at the top: n's text is on line 5 now.
    pane.model.insertLines(1, 3);
    await show('t2');
    pane.update({ activeTaskId: 't2' });
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['n', 5]]);

    // t2 deletes what t1 typed: n's own lines are untouched.
    pane.model.deleteLines(1, 3);
    expect(pane.binding.live.get().map((c) => [c.id, c.startLine])).toEqual([['n', 2]]);
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('an edit made while one task is shown moves the other’s notes, and the save writes each task’s own', async () => {
    const pane = await shared({ t1: [comment('a', 10)], t2: [theirs('n', 20)] });
    await show('t2');
    pane.update({ activeTaskId: 't2' });
    pane.model.insertLines(1, 2);
    expect(linesOf('t1')).toEqual([['a', 12]]);
    expect(linesOf('t2')).toEqual([['n', 22]]);
    await save();
    expect(api['diffComments:move'].mock.calls.map((call: unknown[]) => call[0])).toEqual([
      { taskId: 't1', moves: [{ id: 'a', from: line(10), to: line(12) }] },
      { taskId: 't2', moves: [{ id: 'n', from: line(20), to: line(22) }] },
    ]);
  });
});

describe('the working files’ trackers and the task list', () => {
  it('a task whose folder comes after the file was opened has its notes tracked from then on', async () => {
    inFolder();
    store({ 'a.ts': [comment('c1', 10)] });
    const model = open();
    expect(carried(model)).toEqual([]);
    inFolder('t1');
    expect(carried(model)).toEqual([[10, 10]]);
    model.insertLines(1, 2);
    expect(linesInStore('c1')).toEqual([12, 12]);
  });

  it('a task that leaves the folder is followed no more: what the unsaved edits did to its notes is given up, and the save deletes none', async () => {
    inFolder('t1', 't2');
    storeOf('t2', {
      'a.ts': [comment('n', 3, { taskId: 't2' }), comment('m', 9, { taskId: 't2' })],
    });
    store({ 'a.ts': [comment('c1', 20)] });
    const model = open();
    model.deleteLines(2, 5);
    expect([carried(model), carried(model, 't2')]).toEqual([[[16, 16]], [[5, 5]]]);
    inFolder('t1');
    expect([carried(model), carried(model, 't2')]).toEqual([[[16, 16]], []]);
    // No undo would reach n here any more.
    model.undo();
    await save();
    expect(api['diffComments:move']).not.toHaveBeenCalled();
    expect(api['diffComments:delete']).not.toHaveBeenCalled();
  });

  it('a model opened at a uri whose last one was never said closed takes its place', () => {
    store({ 'a.ts': [comment('c1', 10)] });
    const first = open();
    expect(carried(first)).toEqual([[10, 10]]);
    first.dispose();
    const second = new FakeLineModel(40);
    opened.push(second);
    ranges.opened(second as never);
    expect(carried(second)).toEqual([[10, 10]]);
    expect(first.listening).toBe(0);
    second.insertLines(1, 1);
    expect(linesInStore('c1')).toEqual([11, 11]);
    // A second word of the same model changes nothing.
    ranges.opened(second as never);
    expect(carried(second)).toEqual([[11, 11]]);
    opened.splice(opened.indexOf(first), 1);
  });

  it('taken down, no tracker is left on any model', () => {
    store({ 'a.ts': [comment('c1', 10)], 'b.ts': [comment('c2', 4, { filePath: 'b.ts' })] });
    const a = open();
    const b = open(new FakeLineModel(40, 'file:///w/b.ts'));
    expect([carried(a), carried(b)]).toEqual([[[10, 10]], [[4, 4]]]);
    ranges.dispose();
    expect([a.listening, b.listening]).toEqual([0, 0]);
    a.insertLines(1, 1);
    expect(linesInStore('c1')).toEqual([10, 10]);
    opened.length = 0;
  });
});

describe('a row’s hover', () => {
  it('lights the one comment that claims the line, and none on an overlap', () => {
    store({ 'a.ts': [comment('c1', 3, { endLine: 5 }), comment('c2', 5, { endLine: 6 })] });
    const pane = mount();
    const over = (line: number) =>
      pane.widget.modified.fire('mouseMove', { target: { position: { lineNumber: line } } });
    over(3);
    expect(pane.binding.hovered.get()).toBe('c1');
    expect(
      pane.widget.modified.decorations().some((d) => d.options.className?.endsWith('-hi')),
    ).toBe(true);
    over(5);
    expect(pane.binding.hovered.get()).toBeNull();
    over(6);
    pane.widget.modified.fire('mouseLeave');
    expect(pane.binding.hovered.get()).toBeNull();
  });
});

describe('a pane taken down', () => {
  it('an attach that throws leaves no tracker on the file’s model', () => {
    store({ 'a.ts': [comment('c1', 3, { viewScope: PR_SCOPE })] });
    const model = new FakeLineModel(40);
    const widget = new FakeDiffEditor();
    widget.setModel({ original: new FakeLineModel(40, 'file:///w/a.ts@base'), modified: model });
    // The zones cannot be put on the widget.
    widget.modified.changeViewZones = () => {
      throw new Error('no zones');
    };
    const controller = new EditorController<PaneSurface>([
      createCommentsBinding(fakePage().page).extension,
    ]);
    controller.bind(widget.asMonaco, fakeMonaco);
    const pane = {
      filePath: 'a.ts',
      view: PR,
      activeTaskId: 't1',
      isFileLoaded: true,
      loadId: 1,
      revealCommentId: null,
      onClearReveal: () => {},
    } as unknown as PaneSurface;
    expect(() => controller.update(pane)).toThrow('no zones');
    expect(model.listening).toBe(0);
  });

  it('dispose leaves no listener, decoration or view zone', () => {
    store({
      'a.ts': [
        comment('c1', 3, { viewScope: PR_SCOPE }),
        comment('c2', 7, { viewScope: PR_SCOPE }),
      ],
    });
    const pane = mount({ view: PR }, new FakeLineModel(40, 'git:/w/a.ts?head'));
    pane.binding.compose({ start: 9, end: 9 });
    pane.update({});
    expect(pane.widget.modified.zones.size).toBe(3);
    expect(pane.widget.ledger.live).toBeGreaterThan(0);

    pane.controller.dispose();
    expect(pane.widget.ledger.live).toBe(0);
    expect(pane.model.listening).toBe(0);
    expect(pane.page.pointerListeners()).toBe(0);
    expect(pane.widget.modified.decorations()).toEqual([]);
    expect(pane.widget.modified.zones.size).toBe(0);
    expect(pane.binding.live.get()).toEqual([]);
    // The store no longer reaches the widget.
    store({ 'a.ts': [comment('c9', 2, { viewScope: PR_SCOPE })] });
    expect(pane.binding.live.get()).toEqual([]);
    expect(pane.model.listening).toBe(0);
  });

  it('dispose cancels the frame that would bring a fresh draft’s line into view', () => {
    const pane = mount();
    pane.binding.compose({ start: 9, end: 9 });
    expect(cancelFrame).not.toHaveBeenCalled();
    pane.controller.dispose();
    expect(cancelFrame).toHaveBeenCalledExactlyOnceWith(7);
  });
});

/*
 * A working comment is the whole lines it was written on (`followEdits`):
 * each edit on a real Monaco text model, as the editor makes it, and its
 * undo, which puts the comment back where it was.
 */
describe('a working comment’s lines through an edit and its undo', () => {
  const monaco = textModelMonaco();
  /** `l1`..`l8`, or these lines, open as the working file, with `t1`'s
   *  comments on `lines`. */
  function file(
    comments: Array<[number, number]>,
    text = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8'],
  ) {
    store({
      'a.ts': comments.map(([start, end], i) => comment(`c${i + 1}`, start, { endLine: end })),
    });
    const model = monaco.editor.createModel(text.join('\n'), 'plaintext', monaco.Uri.parse(BUFFER));
    onTestFinished(() => model.dispose());
    open(model as never);
    return model;
  }
  type Change = [
    startLine: number,
    startColumn: number,
    endLine: number,
    endColumn: number,
    text: string,
  ];
  /** One edit of `changes`, a column of 0 being its line's end. */
  function edit(model: ReturnType<typeof file>, ...changes: Change[]) {
    const col = (line: number, column: number) => column || model.getLineMaxColumn(line);
    model.pushStackElement();
    model.pushEditOperations(
      [],
      changes.map(([sl, sc, el, ec, text]) => ({
        range: {
          startLineNumber: sl,
          startColumn: col(sl, sc),
          endLineNumber: el,
          endColumn: col(el, ec),
        },
        text,
      })),
      () => null,
    );
    model.pushStackElement();
  }
  /** Where the store shows each of `count` comments: its lines, or null
   *  while hidden. */
  const where = (count: number) =>
    Array.from({ length: count }, (_, i) => linesInStore(`c${i + 1}`));

  const MAX = 0;
  const rows: Array<{
    name: string;
    comments: Array<[number, number]>;
    text?: string[];
    changes: Change[];
    after: Array<[number, number] | null>;
  }> = [
    // Lines taken out.
    {
      name: 'delete its last line',
      comments: [[3, 5]],
      changes: [[5, 1, 6, 1, '']],
      after: [[3, 4]],
    },
    {
      name: 'delete its first line from the end of the line above',
      comments: [[3, 5]],
      changes: [[2, MAX, 3, MAX, '']],
      after: [[3, 4]],
    },
    {
      name: 'Delete Line on the file’s last line, the comment’s',
      comments: [[8, 8]],
      changes: [[7, MAX, 8, MAX, '']],
      after: [null],
    },
    {
      name: 'delete its one line from the end of the line above',
      comments: [[5, 5]],
      changes: [[4, MAX, 5, MAX, '']],
      after: [null],
    },
    {
      name: 'delete its lines at the end of the file',
      comments: [[7, 8]],
      changes: [[6, MAX, 8, MAX, '']],
      after: [null],
    },
    {
      name: 'join the line above into its one line',
      comments: [[4, 4]],
      changes: [[3, MAX, 4, 1, '']],
      after: [[3, 3]],
    },
    {
      name: 'delete lines 4..6, through its end',
      comments: [[3, 5]],
      changes: [[4, 1, 7, 1, '']],
      after: [[3, 3]],
    },
    {
      name: 'delete lines 2..3, through its start',
      comments: [[3, 5]],
      changes: [[2, 1, 4, 1, '']],
      after: [[2, 3]],
    },
    {
      name: 'select exactly its lines and delete',
      comments: [[3, 5]],
      changes: [[3, 1, 5, MAX, '']],
      after: [[3, 3]],
    },
    {
      name: 'delete a line inside it',
      comments: [[3, 5]],
      changes: [[4, 1, 5, 1, '']],
      after: [[3, 4]],
    },
    // Lines put in.
    {
      name: 'a line above it',
      comments: [[3, 5]],
      changes: [[2, 1, 2, 1, 'x\n']],
      after: [[4, 6]],
    },
    {
      name: 'a line below it',
      comments: [[3, 5]],
      changes: [[6, 1, 6, 1, 'x\n']],
      after: [[3, 5]],
    },
    {
      name: 'a line inside it',
      comments: [[3, 5]],
      changes: [[4, 1, 4, 1, 'x\n']],
      after: [[3, 6]],
    },
    {
      name: 'a line at the start of its first line: it moves down',
      comments: [[3, 5]],
      changes: [[3, 1, 3, 1, 'x\n']],
      after: [[4, 6]],
    },
    {
      name: 'a line at the start of its last line: in',
      comments: [[3, 5]],
      changes: [[5, 1, 5, 1, 'x\n']],
      after: [[3, 6]],
    },
    {
      name: 'a line after the end of its last line: out',
      comments: [[3, 5]],
      changes: [[5, MAX, 5, MAX, '\nx']],
      after: [[3, 5]],
    },
    {
      name: 'Enter in the middle of its last line keeps both halves',
      comments: [[3, 5]],
      changes: [[5, 2, 5, 2, '\n']],
      after: [[3, 6]],
    },
    {
      name: 'Enter in the middle of its first line keeps both halves',
      comments: [[3, 5]],
      changes: [[3, 2, 3, 2, '\n']],
      after: [[3, 6]],
    },
    // On an empty line, its start and its end are one place.
    ...(['\n', '\nx', 'x\n', 'x\ny'] as const).map((text) => ({
      name: `${JSON.stringify(text)} on its one empty line: the line moves down with it`,
      comments: [[5, 5]] as Array<[number, number]>,
      text: ['l1', 'l2', 'l3', 'l4', '', 'l6', 'l7', 'l8'],
      changes: [[5, 1, 5, 1, text]] as Change[],
      after: [[6, 6]] as Array<[number, number]>,
    })),
    // Several changes in one edit (more cursors), either way round.
    {
      name: 'a line above it and Enter in its last line at once',
      comments: [[3, 5]],
      changes: [
        [2, 1, 2, 1, 'x\n'],
        [5, 2, 5, 2, '\n'],
      ],
      after: [[4, 7]],
    },
    {
      name: 'Enter in its last line and a line above it at once',
      comments: [[3, 5]],
      changes: [
        [5, 2, 5, 2, '\n'],
        [2, 1, 2, 1, 'x\n'],
      ],
      after: [[4, 7]],
    },
    {
      name: 'its first line cut short and a line typed at its end at once',
      comments: [[3, 5]],
      changes: [
        [3, 2, 3, MAX, ''],
        [5, MAX, 5, MAX, '\nx'],
      ],
      after: [[3, 5]],
    },
    // All of the text.
    {
      name: 'select all and Delete: what was on the first line stays there',
      comments: [
        [1, 2],
        [3, 5],
      ],
      changes: [[1, 1, 8, MAX, '']],
      after: [[1, 1], null],
    },
    {
      name: 'select all and type',
      comments: [
        [1, 2],
        [3, 5],
      ],
      changes: [[1, 1, 8, MAX, 'x']],
      after: [[1, 1], null],
    },
  ];

  it('an undo past the versions remembered (200) moves the comment as the undo’s edit does, not back where it was', async () => {
    const model = file([[4, 4]]);
    // The line above joined into its line: an undo right after would put
    // it back on line 4 alone.
    edit(model, [3, MAX, 4, 1, '']);
    for (let i = 0; i < 250; i++) edit(model, [1, 1, 1, 1, 'x\n']);
    expect(where(1)).toEqual([[253, 253]]);
    for (let i = 0; i < 250; i++) await model.undo();
    expect(where(1)).toEqual([[3, 3]]);
    // Too far back to be remembered: the undo splits its line, and it keeps
    // both halves.
    await model.undo();
    expect(where(1)).toEqual([[3, 4]]);
    expect(carried(model)).toEqual([[3, 4]]);
  });

  it.each(rows)('$name', async ({ comments, text, changes, after }) => {
    const model = file(comments, text);
    edit(model, ...changes);
    expect(where(comments.length)).toEqual(after);
    expect(carried(model)).toEqual(after.filter((lines) => lines !== null));
    await model.undo();
    expect(where(comments.length)).toEqual(comments);
    expect(carried(model)).toEqual(comments);
    await model.redo();
    expect(where(comments.length)).toEqual(after);
  });
});
