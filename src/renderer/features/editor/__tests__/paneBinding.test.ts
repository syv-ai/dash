import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlameLine } from '@shared/types';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { LoadState } from '../editor/useFileLoad';
import type { EditorView } from '../types';
import { FakeDiffEditor, fakeMonaco } from './helpers/fakeEditor';

/*
 * What a pane binds to its Monaco widget, against a widget that only records
 * (`fakeEditor`): the models each load shows and lets go, the lines a show
 * points at, and blame's hover. Pinned before 8.6 moves these from hooks onto
 * the `EditorController`; `mountPane` is the one place that knows which.
 */

const { fake } = vi.hoisted(() => {
  class FakeModel {
    static all: FakeModel[] = [];
    private listeners = new Set<() => void>();
    private alt = 1;
    disposed = false;
    constructor(
      private value: string,
      public language: string,
      public uri: { toString(): string },
    ) {
      FakeModel.all.push(this);
    }
    getValue() {
      return this.value;
    }
    setValue(text: string) {
      this.value = text;
      this.alt++;
      for (const l of this.listeners) l();
    }
    getAlternativeVersionId() {
      return this.alt;
    }
    getLanguageId() {
      return this.language;
    }
    onDidChangeContent(cb: () => void) {
      this.listeners.add(cb);
      return { dispose: () => this.listeners.delete(cb) };
    }
    isDisposed() {
      return this.disposed;
    }
    dispose() {
      this.disposed = true;
    }
  }
  const uri = (s: string) => ({ toString: () => s });
  const monaco = {
    Uri: {
      file: (p: string) => uri(`file://${p}`),
      from: (u: { scheme: string; path: string; query: string }) =>
        uri(`${u.scheme}:${u.path}?${u.query}`),
      parse: (s: string) => uri(s),
    },
    editor: {
      createModel: (text: string, lang: string, u: { toString(): string }) =>
        new FakeModel(text, lang, u),
      setModelLanguage: (m: FakeModel, lang: string) => {
        m.language = lang;
      },
    },
  };
  return { fake: { FakeModel, monaco } };
});

vi.mock('../monaco-workers', () => ({ monaco: fake.monaco }));
vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const { usePaneModels } = await import('../editor/usePaneModels');
const { useShownLines } = await import('../editor/useShownLines');
const { useGitBlame } = await import('../blame/useGitBlame');

const WORKING: EditorView = { kind: 'working', ref: 'HEAD' };
const COMMIT: EditorView = { kind: 'commit', hash: 'abc' };

let loads = 0;
const loaded = (
  filePath: string,
  over: Partial<LoadState & { kind: 'loaded' }> = {},
): LoadState => ({
  kind: 'loaded',
  loadId: ++loads,
  filePath,
  originalContent: 'base',
  modifiedContent: 'disk',
  mtimeMs: 1,
  sizeBytes: 4,
  isBinary: false,
  isLargeFile: false,
  language: 'typescript',
  modifiedPresent: true,
  ...over,
});

interface PaneProps {
  filePath: string;
  view: EditorView;
  state: LoadState;
  /** The lines `dashctl show` points at, and the show they came with. */
  shown?: { start: number; end: number; nonce: number } | null;
  blame?: boolean;
}

/** A pane bound to a recording widget: what it shows as its props change. */
function mountPane(initial: PaneProps) {
  const widget = new FakeDiffEditor();
  const forceRef = { current: false };
  const handle = renderHook((p: PaneProps) => {
    const models = usePaneModels({
      holder: 'pane:1',
      cwd: '/w',
      filePath: p.filePath,
      view: p.view,
      state: p.state,
      editor: widget.asMonaco,
      forceRef,
    });
    const ready =
      p.state.kind === 'loaded' &&
      models.attachedLoadId === p.state.loadId &&
      p.state.filePath === p.filePath;
    useShownLines({
      editor: widget.asMonaco.getModifiedEditor(),
      monaco: fakeMonaco,
      lines: p.shown ? { start: p.shown.start, end: p.shown.end } : null,
      nonce: p.shown?.nonce ?? null,
      ready,
    });
    const blame = useGitBlame({
      cwd: '/w',
      filePath: p.filePath,
      view: p.view,
      modifiedEditor: widget.asMonaco.getModifiedEditor(),
      monaco: fakeMonaco,
      enabled: p.blame ?? false,
      canBlame: ready,
    });
    return { models, blame: { mark: blame.rulerMark, visible: blame.rulerVisible } };
  }, initial);
  return {
    widget,
    update: (next: PaneProps) => handle.rerender(next),
    unmount: () => handle.unmount(),
    get out() {
      return handle.result;
    },
  };
}

const liveModels = () => fake.FakeModel.all.filter((m) => !m.disposed).map((m) => m.uri.toString());
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const classes = (widget: FakeDiffEditor) =>
  widget.modified.decorations().map((d) => d.options.className);

const blameLine = (line: number, sha: string): BlameLine => ({
  line,
  sha,
  shortSha: sha.slice(0, 7),
  author: 'Ada',
  authorEmail: 'ada@example.com',
  authorTime: 1,
  summary: `commit ${sha}`,
  uncommitted: false,
});

const editorBlame = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  fake.FakeModel.all = [];
  editorBlame.mockReset().mockResolvedValue({
    success: true,
    data: { lines: [blameLine(1, 'aaaaaaa1'), blameLine(2, 'aaaaaaa1'), blameLine(3, 'bbbbbbb2')] },
  });
  installWindow(makeElectronApiMock({ editorBlame }));
});
afterEach(async () => {
  unmountAll();
  await tick();
  resetWindow();
  vi.useRealTimers();
});

describe('a pane’s models', () => {
  it('shows a load’s base beside the working file, which it reports as editable', () => {
    const pane = mountPane({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts') });
    const shown = pane.widget.getModel();
    expect(shown?.original.uri.toString()).toBe('git:/w/a.ts?HEAD');
    expect(shown?.modified.uri.toString()).toBe('file:///w/a.ts');
    expect(pane.out.models.attachedLoadId).toBe(loads);
    expect(pane.out.models.working).toBe(shown?.modified);
  });

  it('shows a commit as two frozen revisions, with no working file to edit', () => {
    const pane = mountPane({ filePath: 'a.ts', view: COMMIT, state: loaded('a.ts') });
    expect(pane.widget.getModel()?.modified.uri.toString()).toBe('git:/w/a.ts?abc');
    expect(pane.out.models.working).toBeNull();
  });

  it('model retain/release balance across open, switch and close', async () => {
    const pane = mountPane({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts') });
    expect(liveModels()).toEqual(['git:/w/a.ts?HEAD', 'file:///w/a.ts']);

    // While the next file loads, the widget keeps (and holds) the one it shows.
    pane.update({ filePath: 'b.ts', view: WORKING, state: { kind: 'loading' } });
    await tick();
    expect(liveModels()).toEqual(['git:/w/a.ts?HEAD', 'file:///w/a.ts']);

    pane.update({ filePath: 'b.ts', view: WORKING, state: loaded('b.ts') });
    await tick();
    expect(liveModels()).toEqual(['git:/w/b.ts?HEAD', 'file:///w/b.ts']);

    pane.unmount();
    await tick();
    expect(liveModels()).toEqual([]);
  });

  it('a fresh load of the file on screen keeps its models', async () => {
    const pane = mountPane({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts') });
    const before = pane.widget.getModel();
    pane.update({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts') });
    await tick();
    expect(pane.widget.getModel()).toEqual(before);
    expect(fake.FakeModel.all).toHaveLength(2);
    expect(pane.out.models.attachedLoadId).toBe(loads);
  });

  it('a file shown again comes back where it was scrolled', async () => {
    const pane = mountPane({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts') });
    pane.update({ filePath: 'b.ts', view: WORKING, state: loaded('b.ts') });
    expect(pane.widget.restored).toEqual([]);
    pane.update({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts') });
    expect(pane.widget.restored).toEqual([{ at: 'file:///w/a.ts', n: 1 }]);
  });

  it('shows nothing of a binary file', () => {
    const pane = mountPane({
      filePath: 'a.png',
      view: WORKING,
      state: loaded('a.png', { isBinary: true }),
    });
    expect(pane.widget.getModel()).toBeNull();
    expect(pane.out.models.attachedLoadId).toBe(0);
  });
});

describe('the lines a show points at', () => {
  const shown = (nonce: number) => ({ start: 3, end: 5, nonce });

  it('are washed, with the cursor at their start and the view centred on them', () => {
    const pane = mountPane({
      filePath: 'a.ts',
      view: WORKING,
      state: loaded('a.ts'),
      shown: shown(1),
    });
    const { modified } = pane.widget;
    expect(modified.decorations()).toEqual([
      {
        range: expect.objectContaining({ startLineNumber: 3, endLineNumber: 5 }),
        options: {
          isWholeLine: true,
          className: 'monaco-shown-line',
          marginClassName: 'monaco-shown-line-margin',
        },
      },
    ]);
    expect(modified.position).toEqual({ lineNumber: 3, column: 1 });
    expect(modified.calls).toEqual([['revealLinesInCenter', 3, 5]]);
  });

  it('wait for the file to be on screen', () => {
    const pane = mountPane({
      filePath: 'a.ts',
      view: WORKING,
      state: { kind: 'loading' },
      shown: shown(1),
    });
    expect(pane.widget.modified.decorations()).toEqual([]);
    pane.update({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts'), shown: shown(1) });
    expect(classes(pane.widget)).toEqual(['monaco-shown-line']);
  });

  it('are applied once per show: a render with the same show moves nothing', () => {
    const props = { filePath: 'a.ts', view: WORKING, state: loaded('a.ts'), shown: shown(1) };
    const pane = mountPane(props);
    pane.update({ ...props });
    expect(pane.widget.modified.calls).toHaveLength(1);
    pane.update({ ...props, shown: shown(2) });
    expect(pane.widget.modified.calls).toHaveLength(2);
    expect(classes(pane.widget)).toEqual(['monaco-shown-line']);
  });

  it('lose the wash when the person clicks or types, not when code moves the cursor', () => {
    const pane = mountPane({
      filePath: 'a.ts',
      view: WORKING,
      state: loaded('a.ts'),
      shown: shown(1),
    });
    pane.widget.modified.fire('changeCursorPosition', { source: 'api' });
    expect(classes(pane.widget)).toEqual(['monaco-shown-line']);
    pane.widget.modified.fire('changeCursorPosition', { source: 'mouse' });
    expect(classes(pane.widget)).toEqual([]);
  });

  it('switching file disposes every decoration and listener', () => {
    const pane = mountPane({
      filePath: 'a.ts',
      view: WORKING,
      state: loaded('a.ts'),
      shown: shown(1),
    });
    const before = pane.widget.modified.listeners('changeCursorPosition');
    expect(before).toBeGreaterThan(0);
    pane.update({ filePath: 'b.ts', view: WORKING, state: loaded('b.ts'), shown: null });
    expect(pane.widget.modified.decorations()).toEqual([]);
    expect(pane.widget.modified.listeners('changeCursorPosition')).toBe(before - 1);
  });
});

describe('blame', () => {
  const open = async () => {
    const pane = mountPane({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts'), blame: true });
    await tick();
    return pane;
  };
  const hover = (pane: ReturnType<typeof mountPane>, lineNumber: number | null) =>
    pane.widget.modified.fire('mouseMove', {
      target: { position: lineNumber === null ? null : { lineNumber } },
    });

  it('asks for the working file’s blame once the file is on screen', async () => {
    await open();
    expect(editorBlame).toHaveBeenCalledTimes(1);
    expect(editorBlame).toHaveBeenCalledWith({ cwd: '/w', filePath: 'a.ts', ref: null });
  });

  it('asks for nothing while it is switched off', async () => {
    const pane = mountPane({
      filePath: 'a.ts',
      view: WORKING,
      state: loaded('a.ts'),
      blame: false,
    });
    await tick();
    expect(editorBlame).not.toHaveBeenCalled();
    expect(pane.widget.modified.listeners('mouseMove')).toBe(0);
  });

  it('resting on a line tints its commit’s run and marks it on the ruler', async () => {
    const pane = await open();
    hover(pane, 2);
    await tick(349);
    expect(classes(pane.widget)).toEqual([]);
    await tick(1);
    expect(pane.widget.modified.decorations()).toEqual([
      {
        range: expect.objectContaining({ startLineNumber: 1, endLineNumber: 2 }),
        options: { isWholeLine: true, className: 'monaco-blame-block' },
      },
    ]);
    expect(pane.out.blame.visible).toBe(true);
    expect(pane.out.blame.mark).toMatchObject({
      lineStart: 1,
      lineEnd: 2,
      label: { author: 'Ada', shortSha: 'aaaaaaa' },
    });
  });

  it('leaving the code fades the tint out, then drops it', async () => {
    const pane = await open();
    hover(pane, 3);
    await tick(350);
    pane.widget.modified.fire('mouseLeave');
    await tick(160);
    expect(classes(pane.widget)).toEqual(['monaco-blame-block-out']);
    expect(pane.out.blame.visible).toBe(false);
    await tick(320);
    expect(classes(pane.widget)).toEqual([]);
  });

  it('switched off, it drops its tint and every listener', async () => {
    const pane = await open();
    hover(pane, 1);
    await tick(350);
    pane.update({ filePath: 'a.ts', view: WORKING, state: loaded('a.ts'), blame: false });
    expect(classes(pane.widget)).toEqual([]);
    expect(pane.widget.modified.listeners('mouseMove')).toBe(0);
    expect(pane.out.blame.visible).toBe(false);
  });
});

describe('a pane taken down', () => {
  it('dispose leaves no listener', async () => {
    const pane = mountPane({
      filePath: 'a.ts',
      view: WORKING,
      state: loaded('a.ts'),
      shown: { start: 1, end: 2, nonce: 1 },
      blame: true,
    });
    await tick();
    expect(pane.widget.ledger.live).toBeGreaterThan(0);
    pane.unmount();
    expect(pane.widget.ledger.live).toBe(0);
    expect(pane.widget.modified.decorations()).toEqual([]);
  });
});
