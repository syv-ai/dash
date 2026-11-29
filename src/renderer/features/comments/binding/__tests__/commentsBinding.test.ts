import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffComment } from '@shared/types';
import { EditorController, type EditorView, type PaneSurface } from '@renderer/features/editor';
import {
  FakeDiffEditor,
  FakeLineModel,
  fakeMonaco,
} from '@renderer/features/editor/__tests__/helpers/fakeEditor';
import { useCommentsStore } from '../../commentsStore';
import type { ZoneDeps } from '../../overlay/viewzones';
import { createCommentsBinding } from '../commentsBinding';

/*
 * A pane's comments on a recording Monaco widget: what the binding draws on
 * it for what the store holds, and what it leaves behind.
 */

const WORKING = { kind: 'working' } as EditorView;

const comment = (id: string, startLine: number, over: Partial<DiffComment> = {}): DiffComment => ({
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
  updatedAt: '',
  ...over,
});

const store = (byFile: Record<string, DiffComment[]>) =>
  useCommentsStore.setState({ taskId: 't1', disabled: false, isReady: true, byFile });

/** The page the view zones measure in: sizes come when a test says. */
function page(): ZoneDeps & { resize(el: object, px: number): void } {
  const observers = new Map<object, (px: number) => void>();
  return {
    observe(el, onHeight) {
      observers.set(el, onHeight);
      return () => void observers.delete(el);
    },
    spacer: () => ({}) as HTMLElement,
    resize: (el, px) => observers.get(el)?.(px),
  };
}

function mount(over: Partial<PaneSurface> = {}) {
  const widget = new FakeDiffEditor();
  const model = new FakeLineModel(40);
  widget.setModel({ original: new FakeLineModel(40, 'file:///w/a.ts@base'), modified: model });
  const binding = createCommentsBinding(page());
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

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  store({});
});
afterEach(() => vi.unstubAllGlobals());

describe('a pane’s comments on its widget', () => {
  it('decorations equal the stored comments for the file', () => {
    store({
      'a.ts': [comment('c1', 3), comment('c2', 9, { endLine: 11, kind: 'comment' })],
      'b.ts': [comment('c3', 5, { filePath: 'b.ts' })],
    });
    const pane = mount();
    expect(pane.model.tracked()).toEqual([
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

  it('a comment added to the store adds one decoration', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    const first = pane.binding.live.get()[0];
    store({ 'a.ts': [comment('c1', 3), comment('c2', 7)] });
    expect(pane.model.tracked()).toEqual([
      [3, 3],
      [7, 7],
    ]);
    // The one already there keeps its decoration.
    expect(pane.binding.live.get()[0]).toBe(first);
  });

  it('a comment removed from the store loses its decoration', () => {
    store({ 'a.ts': [comment('c1', 3), comment('c2', 7)] });
    const pane = mount();
    store({ 'a.ts': [comment('c2', 7)] });
    expect(pane.model.tracked()).toEqual([[7, 7]]);
    expect(pane.rules()).toEqual([[7, 'monaco-comment-rule-note']]);
  });

  it('an edit in the store reaches the live comment without moving it', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    const { decorationId } = pane.binding.live.get()[0]!;
    pane.model.moveDecoration(decorationId, 5, 5);
    store({ 'a.ts': [comment('c1', 3, { text: 'edited', sent: true })] });
    expect(pane.binding.live.get()[0]).toMatchObject({ text: 'edited', sent: true, decorationId });
    expect(pane.model.tracked()).toEqual([[5, 5]]);
  });

  it('holds nothing while the file loads, and anchors again from the store after', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.update({ isFileLoaded: false });
    expect(pane.model.tracked()).toEqual([]);
    expect(pane.binding.live.get()).toEqual([]);
    pane.update({ isFileLoaded: true });
    expect(pane.model.tracked()).toEqual([[3, 3]]);
  });

  it('holds nothing for another task’s folder', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    expect(mount({ activeTaskId: null }).binding.live.get()).toEqual([]);
  });

  it('switching file writes the live ranges to the store under the file left', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.model.moveDecoration(pane.binding.live.get()[0]!.decorationId, 6, 6);
    const snapshotRanges = vi.fn();
    useCommentsStore.setState({ snapshotRanges });
    pane.update({ filePath: 'b.ts', isFileLoaded: false });
    expect(snapshotRanges).toHaveBeenCalledExactlyOnceWith('a.ts', [
      { id: 'c1', startLine: 6, endLine: 6 },
    ]);
  });

  it('typing that moves a comment republishes it at its new lines', () => {
    store({ 'a.ts': [comment('c1', 3)] });
    const pane = mount();
    pane.model.moveDecoration(pane.binding.live.get()[0]!.decorationId, 4, 4);
    pane.widget.modified.fire('changeModelContent', {
      changes: [
        {
          range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
          text: '\n',
        },
      ],
    });
    expect(pane.binding.live.get()[0]).toMatchObject({ startLine: 4, endLine: 4 });
    expect(pane.rules()).toEqual([[4, 'monaco-comment-rule-note']]);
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
    const addComment = vi.fn(() => comment('new', 4));
    useCommentsStore.setState({ addComment });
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
    });
    expect(pane.binding.composer.get().range).toBeNull();
  });

  it('saves an edit over the comment as it was when the edit began', () => {
    const updateText = vi.fn();
    useCommentsStore.setState({ updateText });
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

  it('closes when a fresh load comes on screen', () => {
    const pane = mount();
    pane.binding.compose({ start: 4, end: 4 });
    pane.update({ loadId: 2 });
    expect(pane.binding.composer.get().range).toBeNull();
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
  it('dispose leaves no listener, decoration or view zone', () => {
    store({ 'a.ts': [comment('c1', 3), comment('c2', 7)] });
    const pane = mount();
    pane.binding.compose({ start: 9, end: 9 });
    pane.update({});
    expect(pane.widget.modified.zones.size).toBe(3);
    expect(pane.widget.ledger.live).toBeGreaterThan(0);

    pane.controller.dispose();
    expect(pane.widget.ledger.live).toBe(0);
    expect(pane.model.tracked()).toEqual([]);
    expect(pane.widget.modified.decorations()).toEqual([]);
    expect(pane.widget.modified.zones.size).toBe(0);
    expect(pane.binding.editor.get()).toBeNull();
    // The store no longer reaches the widget.
    store({ 'a.ts': [comment('c9', 2)] });
    expect(pane.model.tracked()).toEqual([]);
  });
});
