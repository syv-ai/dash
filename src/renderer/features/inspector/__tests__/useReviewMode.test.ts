import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrRef, PrReview, PrReviewThread, RelevantPrs } from '@shared/types';

/*
 * Review mode as the task sidebar shows it: useReviewMode on the real mode
 * store (`reviewMode`'s machine), with main's IPC and the PR cache's readers
 * as stand-ins. What entering, a mode arriving or ending, a push, and the
 * jumps do to the sidebar's view and the editor's. Each test has its own
 * task: the mode store is the module's one.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const h = vi.hoisted(() => {
  const prState = {
    relevant: {} as Record<string, unknown>,
    byPr: {} as Record<string, unknown>,
  };
  const found = { byTask: {} as Record<string, unknown[]> };
  const actions = { loadPrs: vi.fn(async () => {}) };
  const prCommits = { commits: [], loading: false };
  return {
    prState,
    found,
    actions,
    prCommits,
    /** The real mode store's reader, once it is imported (below). */
    modeOf: (_taskId: string): PrRef | null | undefined => undefined,
    usePrCommits: vi.fn(() => prCommits),
    openFileAt: vi.fn(),
  };
});

// The PR cache's readers, standing on the test's state.
vi.mock('@renderer/features/review/prHooks', () => ({
  useTaskPrs: (t: { id: string }) => ({
    relevant: h.prState.relevant[t.id] ?? null,
    mode: h.modeOf(t.id),
    refresh: () => void h.actions.loadPrs(),
  }),
  usePrReview: (target: { number: number } | null) =>
    target ? (h.prState.byPr[`github:${target.number}`] ?? null) : null,
  useBranchPrs: (taskId: string) => {
    const current = h.found.byTask[taskId];
    return current && { current, all: current };
  },
}));

vi.mock('@renderer/features/editor/data/usePrCommits', () => ({ usePrCommits: h.usePrCommits }));
vi.mock('@renderer/features/editor/openFileAt', () => ({ openFileAt: h.openFileAt }));

const { useReviewMode } = await import('../useReviewMode');
const { reviewSurface } = await import('../reviewSurface');
const { initialSegment } = await import('../taskSidebar');
const { useReviewModes, modeOf } = await import('@renderer/features/review');
h.modeOf = modeOf;
const { usePrCommits, openFileAt, prCommits } = h;

/** A sidebar view (sidebarState's CodeSegment). */
type CodeSegment = Parameters<ReturnType<typeof useReviewMode>['onSegment']>[0];

let tasks = 0;
let task = { id: 't0', branch: 'feat', path: '/w', projectId: 'p1' };
const PR: PrRef = { provider: 'github', number: 7 } as PrRef;
const PR8: PrRef = { provider: 'github', number: 8 } as PrRef;
let api: ReturnType<typeof makeElectronApiMock>;
const detaches: (() => void)[] = [];

type View =
  | { kind: 'working'; ref?: string }
  | { kind: 'commit' }
  | { kind: 'pr'; provider: string; number: number; base: string; head: string };

function review(over: Partial<PrReview> = {}): PrReview {
  return {
    provider: 'github',
    number: 7,
    title: 'PR',
    body: 'body',
    base: 'b1',
    head: 'h1',
    threads: [],
    files: [],
    conversation: [],
    ...over,
  } as unknown as PrReview;
}

const thread = (over: Partial<PrReviewThread>): PrReviewThread =>
  ({
    id: 'th',
    path: 'src/a.ts',
    line: 10,
    startLine: null,
    side: 'RIGHT',
    isOutdated: false,
    resolved: false,
    comments: [],
    ...over,
  }) as PrReviewThread;

function setup(initial: { segment?: CodeSegment | 'details'; view?: View } = {}) {
  const state = {
    segment: initial.segment ?? ('files' as CodeSegment | 'details'),
    view: initial.view ?? ({ kind: 'working', ref: 'HEAD' } as View),
  };
  // As the workspace and the sidebar: what a call picks reads back at once.
  const ws = {
    currentView: () => state.view,
    selectView: vi.fn((v: View) => {
      state.view = v;
    }),
    showPr: vi.fn(async (pr: PrRef, signal?: AbortSignal) => {
      await Promise.resolve();
      if (signal?.aborted) return false;
      const r = h.prState.byPr[`${pr.provider}:${pr.number}`] as PrReview | undefined;
      state.view = {
        kind: 'pr',
        provider: pr.provider,
        number: pr.number,
        base: r?.base ?? '',
        head: r?.head ?? '',
      };
      return true;
    }),
    revealComment: vi.fn(),
  };
  const sidebar = {
    currentSegment: () => state.segment,
    showSegment: vi.fn((s: CodeSegment) => {
      state.segment = s;
    }),
    openFile: vi.fn(),
    openEditor: vi.fn(),
  };
  // The sidebar's boot module wires the surface once the task opens.
  const leave = useReviewModes.getState().attach(task.id, reviewSurface(ws as never, sidebar));
  detaches.push(leave);
  const hook = renderHook(() => useReviewMode(task, ws as never, sidebar));
  return { hook, ws, sidebar, state, leave };
}

/** Main settles the task's mode (as a `prs:changed` reload would). */
function setMode(mode: PrRef | null, relevant: RelevantPrs | null = null) {
  h.prState.relevant[task.id] = relevant;
  const { ask, settle } = useReviewModes.getState();
  settle(task.id, mode, ask(task.id));
}

beforeEach(() => {
  task = { ...task, id: `t${++tasks}` };
  h.prState.relevant = {};
  h.prState.byPr = {};
  h.found.byTask = {};
  vi.clearAllMocks();
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => {
  unmountAll();
  for (const leave of detaches.splice(0)) leave();
  resetWindow();
});

describe('useTaskPrs (through useReviewMode)', () => {
  it('the mode is unknown until main answers', () => {
    const { hook } = setup();
    expect(hook.result.mode).toBeNull();
    expect(hook.result.relevant).toBeNull();
  });

  it('refreshPrs lists again', () => {
    const { hook } = setup();
    hook.result.refreshPrs();
    expect(h.actions.loadPrs).toHaveBeenCalledTimes(1);
  });
});

describe('useReviewMode: entering', () => {
  it('enter puts the task in review mode for the PR at once, and saves it', () => {
    const { hook } = setup();
    hook.result.enter(PR);
    expect(modeOf(task.id)).toEqual(PR);
    expect(api.prReviewSetMode).toHaveBeenCalledWith({ taskId: task.id, pr: PR });
  });

  it('once the mode arrives the sidebar shows Overview and the editor the PR', () => {
    const { hook, ws, sidebar } = setup();
    setMode(null);
    hook.rerender();
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    hook.rerender();
    expect(sidebar.showSegment).toHaveBeenCalledWith('overview');
    expect(ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
    expect(hook.result.mode).toEqual(PR);
    expect(hook.result.review?.head).toBe('h1');
  });

  it('entering on a view lands there instead of Overview', () => {
    const { hook, sidebar } = setup();
    setMode(null);
    hook.rerender();
    hook.result.enter(PR, 'threads');
    expect(sidebar.showSegment).toHaveBeenLastCalledWith('threads');
  });

  it('entering another PR with a landing shows that view (R5)', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ segment: 'overview' });
    hook.result.enter(PR8, 'threads');
    expect(sidebar.showSegment).toHaveBeenLastCalledWith('threads');
    expect(ws.showPr).toHaveBeenLastCalledWith(PR8, expect.any(AbortSignal));
  });

  it('entering another PR with no landing keeps the view the sidebar shows', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ segment: 'history' });
    hook.result.enter(PR8);
    expect(sidebar.showSegment).not.toHaveBeenCalled();
    expect(ws.showPr).toHaveBeenLastCalledWith(PR8, expect.any(AbortSignal));
  });

  it('leaving review mode while its PR loads aborts the show (R1)', () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.enter(PR);
    const signal = ws.showPr.mock.calls[0]![1] as AbortSignal | undefined;
    expect(signal?.aborted).toBe(false);
    hook.result.exit();
    expect(signal?.aborted).toBe(true);
  });

  it('switching PR while the first loads aborts the first show (R1)', () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.enter(PR);
    hook.result.enter(PR8);
    expect(ws.showPr.mock.calls.map(([pr, signal]) => [pr.number, signal?.aborted])).toEqual([
      [7, true],
      [8, false],
    ]);
  });

  it('leaving the task while its PR loads aborts the show (R1)', () => {
    setMode(null);
    const { hook, ws, leave } = setup();
    hook.result.enter(PR);
    leave();
    expect(ws.showPr.mock.calls[0]![1]?.aborted).toBe(true);
  });

  it("a task already in review mode at mount is not switched: it starts on initialSegment's Overview", () => {
    setMode(PR);
    expect(initialSegment(task.id)).toBe('overview');
    const { sidebar } = setup({ segment: 'overview' });
    expect(sidebar.showSegment).not.toHaveBeenCalled();
  });

  it('a mode main settles after mount (unknown, then on) shows Overview', () => {
    const { hook, sidebar } = setup();
    setMode(PR);
    hook.rerender();
    expect(sidebar.showSegment).toHaveBeenCalledWith('overview');
  });

  it('a push re-points the editor at the new head', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws } = setup({
      segment: 'overview',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    expect(ws.showPr).not.toHaveBeenCalled();
    // The review loading at the head shown moves nothing; a push does.
    useReviewModes.getState().headMoved(task.id, { base: 'b1', head: 'h1' });
    expect(ws.showPr).not.toHaveBeenCalled();
    h.prState.byPr['github:7'] = review({ head: 'h2' });
    useReviewModes.getState().headMoved(task.id, { base: 'b1', head: 'h2' });
    hook.rerender();
    expect(ws.showPr).toHaveBeenCalledTimes(1);
  });

  it('a push leaves a commit picked in History alone', () => {
    setMode(PR);
    const { ws } = setup({ segment: 'history', view: { kind: 'commit' } });
    useReviewModes.getState().headMoved(task.id, { base: 'b1', head: 'h2' });
    expect(ws.showPr).not.toHaveBeenCalled();
  });

  it('a commit picked in review mode is left alone', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { ws } = setup({ segment: 'history', view: { kind: 'commit' } });
    expect(ws.showPr).not.toHaveBeenCalled();
    expect(ws.selectView).not.toHaveBeenCalled();
  });
});

describe('useReviewMode: exiting', () => {
  it('exit ends the mode at once, saves that, and applies the exit rule', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({
      segment: 'threads',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    hook.result.exit();
    expect(modeOf(task.id)).toBeNull();
    expect(api.prReviewSetMode).toHaveBeenLastCalledWith({ taskId: task.id, pr: null });
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
    expect(sidebar.showSegment).toHaveBeenCalledWith('files');
  });

  it('when main ends the mode the editor goes back to the working tree and Overview leaves for Files', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws, sidebar, state } = setup({
      segment: 'overview',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    setMode(null);
    hook.rerender();
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
    expect(sidebar.showSegment).toHaveBeenCalledWith('files');
    expect(state.view.kind).toBe('working');
  });

  it("a commit shown when the mode ends goes back to the working tree too (it was one of the PR's)", () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'history', view: { kind: 'commit' } });
    setMode(null);
    hook.rerender();
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
  });

  it('out of review mode a PR view is never kept', () => {
    setMode(null);
    const { ws } = setup({
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b', head: 'h' },
    });
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
  });
});

describe('useReviewMode: navigate', () => {
  const PR_VIEW: View = { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' };

  it('a working note from review mode exits it first, then opens the note', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws, sidebar } = setup({ segment: 'overview', view: PR_VIEW });
    hook.result.navigate('live', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toBeNull();
    expect(sidebar.openEditor).toHaveBeenCalledTimes(1);
    expect(ws.selectView.mock.calls).toEqual([[{ kind: 'working', ref: 'HEAD' }]]);
    expect(ws.revealComment).toHaveBeenCalledWith('src/a.ts', 'c1', 'live');
    const exitAt = ws.selectView.mock.invocationCallOrder[0]!;
    expect(ws.revealComment.mock.invocationCallOrder[0]!).toBeGreaterThan(exitAt);
  });

  it('a working note from a commit picked in review mode exits it too', () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'history', view: { kind: 'commit' } });
    hook.result.navigate('live', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toBeNull();
    expect(ws.selectView.mock.calls).toEqual([[{ kind: 'working', ref: 'HEAD' }]]);
  });

  it("a commit's note from review mode exits it and shows the commit", () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'overview', view: PR_VIEW });
    hook.result.navigate('commit:abc', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toBeNull();
    expect(ws.selectView).toHaveBeenLastCalledWith({ kind: 'commit', hash: 'abc' });
    expect(ws.revealComment).toHaveBeenCalledWith('src/a.ts', 'c1', 'commit:abc');
  });

  it("a note of the PR's own reveals in the PR's view, staying in the mode", () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'overview', view: PR_VIEW });
    hook.result.navigate('pr:github:7', 'src/a.ts', 'c1');
    expect(ws.revealComment).toHaveBeenCalledWith('src/a.ts', 'c1', 'pr:github:7');
    expect(modeOf(task.id)).toEqual(PR);
    expect(api.prReviewSetMode).not.toHaveBeenCalled();
  });

  it("a note of the PR's own from a commit picked in History shows the PR again, called off with the mode (R1)", () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'history', view: { kind: 'commit' } });
    hook.result.navigate('pr:github:7', 'src/a.ts', 'c1');
    expect(ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
    expect(modeOf(task.id)).toEqual(PR);
    hook.result.exit();
    expect(ws.showPr.mock.calls[0]![1]?.aborted).toBe(true);
  });

  it("a note on a PR from normal mode enters that PR's review mode", () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.navigate('pr:github:8', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toEqual(PR8);
    expect(ws.showPr).toHaveBeenCalledWith(PR8, expect.any(AbortSignal));
    expect(ws.revealComment).toHaveBeenCalledWith('src/a.ts', 'c1', 'pr:github:8');
  });

  it("a note on another PR from review mode enters that PR's, not normal mode", () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'overview', view: PR_VIEW });
    hook.result.navigate('pr:github:8', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toEqual(PR8);
    expect(ws.showPr).toHaveBeenLastCalledWith(PR8, expect.any(AbortSignal));
    expect(ws.selectView).not.toHaveBeenCalled();
  });

  it('out of review mode a working note opens at once, leaving a commit shown', () => {
    setMode(null);
    const { hook, ws } = setup({ view: { kind: 'commit' } });
    hook.result.navigate('live', 'a', 'c');
    expect(ws.selectView.mock.calls).toEqual([[{ kind: 'working', ref: 'HEAD' }]]);
    expect(ws.revealComment).toHaveBeenCalledWith('a', 'c', 'live');
  });

  it("out of review mode a commit's note shows the commit", () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.navigate('commit:abc', 'a', 'c');
    expect(ws.selectView.mock.calls).toEqual([[{ kind: 'commit', hash: 'abc' }]]);
  });
});

describe('useReviewMode: the surface between renders', () => {
  it('exit then enter at once shows the PR again: the exit is not read off the last render', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws } = setup({
      segment: 'overview',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    hook.result.exit();
    hook.result.enter(PR);
    expect(ws.selectView).toHaveBeenCalledTimes(1);
    expect(ws.showPr).toHaveBeenCalledTimes(1);
  });

  it('enter then exit at once never shows the PR and leaves the view alone, the sidebar back on Files', async () => {
    setMode(null);
    h.prState.byPr['github:7'] = review();
    const { hook, ws, sidebar, state } = setup();
    hook.result.enter(PR);
    hook.result.exit();
    await Promise.resolve();
    expect(ws.selectView).not.toHaveBeenCalled();
    expect(state.view).toEqual({ kind: 'working', ref: 'HEAD' });
    expect(sidebar.showSegment.mock.calls).toEqual([['overview'], ['files']]);
  });

  it('a restored commit dropped for the working tree returns to the PR in review mode, and stays there out of it', () => {
    setMode(PR);
    const { state, ws } = setup({ segment: 'history', view: { kind: 'commit' } });
    expect(ws.showPr).not.toHaveBeenCalled();
    state.view = { kind: 'working', ref: 'HEAD' };
    useReviewModes.getState().reconcile(task.id);
    expect(ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));

    setMode(null);
    ws.showPr.mockClear();
    ws.selectView.mockClear();
    useReviewModes.getState().reconcile(task.id);
    expect(ws.showPr).not.toHaveBeenCalled();
    expect(ws.selectView).not.toHaveBeenCalled();
  });
});

describe('useReviewMode: expandOn and openFile', () => {
  it('expands on nothing in normal mode, and never on History', () => {
    setMode(null);
    const { hook } = setup();
    expect(hook.result.expandOn('files')).toBe(false);
    setMode(PR);
    hook.rerender();
    expect(hook.result.expandOn('history')).toBe(false);
  });

  it("Files and Overview open the PR's first changed file in tree order, as a preview", () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review({
      files: [{ path: 'src/z.ts' }, { path: 'a.ts' }, { path: 'src/b.ts' }] as never,
    });
    const { hook, sidebar } = setup({ segment: 'overview' });
    expect(hook.result.expandOn('files')).toBe(true);
    expect(sidebar.openFile).toHaveBeenCalledTimes(1);
    expect(sidebar.openFile.mock.calls[0]![1]).toEqual({ preview: true });
  });

  it('with no changed files it expands on the editor as it is', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, sidebar } = setup({ segment: 'overview' });
    expect(hook.result.expandOn('overview')).toBe(true);
    expect(sidebar.openEditor).toHaveBeenCalled();
  });

  it("Threads opens the first open thread's file at its lines", () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review({
      threads: [
        thread({ id: 'done', path: 'a.ts', resolved: true }),
        thread({ id: 'open', path: 'b.ts', line: 12, startLine: 9 }),
      ],
    });
    const { hook } = setup({ segment: 'threads', view: { kind: 'commit' } });
    expect(hook.result.expandOn('threads')).toBe(true);
    expect(openFileAt).toHaveBeenCalledWith(
      'b.ts',
      expect.objectContaining({ startLineNumber: 9, endLineNumber: 12 }),
    );
  });

  it('openFile shows the PR first when the editor is elsewhere, called off with the mode (R1)', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ segment: 'files', view: { kind: 'commit' } });
    hook.result.openFile('x.ts');
    expect(ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
    expect(sidebar.openFile).toHaveBeenCalledWith('x.ts', { preview: true });
    hook.result.exit();
    expect(ws.showPr.mock.calls[0]![1]?.aborted).toBe(true);
  });
});

describe('useReviewMode: onSegment', () => {
  it('leaving History from a commit: the working tree in normal mode, the PR in review mode', () => {
    setMode(null);
    const normal = setup({ segment: 'history', view: { kind: 'commit' } });
    normal.hook.result.onSegment('files');
    expect(normal.ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });

    setMode(PR);
    const reviewing = setup({ segment: 'history', view: { kind: 'commit' } });
    reviewing.hook.result.onSegment('files');
    expect(reviewing.ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
  });

  it('going to History, or from a non-commit view, changes nothing', () => {
    setMode(null);
    const { hook, ws } = setup({ segment: 'files', view: { kind: 'commit' } });
    ws.selectView.mockClear();
    hook.result.onSegment('history');
    expect(ws.selectView).not.toHaveBeenCalled();
  });
});

describe("useReviewMode: the branch's own PR", () => {
  const relevant = (n: number) =>
    ({
      from: [{ provider: 'github', number: n, title: `PR ${n}`, additions: 3, deletions: 1 }],
      into: [],
    }) as unknown as RelevantPrs;

  it('reads its review, and offers it to History in normal mode', () => {
    setMode(null, relevant(9));
    const { hook } = setup();
    expect(hook.result.own).toMatchObject({ number: 9, threads: 0 });
    expect(hook.result.historyPr).toMatchObject({
      number: 9,
      title: 'PR 9',
      body: null,
      threads: null,
      additions: 3,
      deletions: 1,
    });
    h.prState.byPr['github:9'] = review({
      number: 9,
      body: 'b',
      threads: [thread({}), thread({ resolved: true })],
    });
    hook.rerender();
    expect(hook.result.historyPr).toMatchObject({ body: 'b', threads: 1 });
  });

  it("History's row enters review mode for it", () => {
    setMode(null, relevant(9));
    const { hook } = setup();
    hook.result.historyPr!.onOpen();
    expect(modeOf(task.id)).toEqual({ provider: 'github', number: 9 });
  });

  it("History's row shows the PR's state, a draft as a draft", () => {
    setMode(null, {
      from: [{ provider: 'github', number: 9, title: 'PR 9', state: 'open', draft: true }],
      into: [],
    } as unknown as RelevantPrs);
    const { hook } = setup();
    expect(hook.result.historyPr?.state).toBe('draft');
  });

  it('before the relevant listing, an open PR the lookup found stands in', () => {
    setMode(null);
    h.found.byTask[task.id] = [{ provider: 'github', number: 4, title: 'x', state: 'open' }];
    const { hook } = setup();
    expect(hook.result.own?.number).toBe(4);
    h.found.byTask[task.id] = [{ provider: 'github', number: 4, title: 'x', state: 'merged' }];
    hook.rerender();
    expect(hook.result.own).toBeNull();
  });

  it("in review mode History has no PR row, and lists the PR's commits", () => {
    setMode(PR, relevant(7));
    h.prState.byPr['github:7'] = review();
    const { hook } = setup({ segment: 'overview' });
    expect(hook.result.historyPr).toBeNull();
    expect(hook.result.commits).toBe(prCommits);
    expect(usePrCommits).toHaveBeenLastCalledWith('/w', { number: 7, base: 'b1', head: 'h1' });
  });

  it('in normal mode there are no PR commits', () => {
    setMode(null);
    const { hook } = setup();
    expect(hook.result.commits).toBeNull();
    expect(usePrCommits).toHaveBeenLastCalledWith('/w', null);
  });
});

describe('initialSegment', () => {
  it('Overview for a task the store knows is in review mode, else Files', () => {
    expect(initialSegment(task.id)).toBe('files');
    setMode(null);
    expect(initialSegment(task.id)).toBe('files');
    setMode(PR);
    expect(initialSegment(task.id)).toBe('overview');
  });
});
