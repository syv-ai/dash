import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrRef, PrReview, PrReviewThread, RelevantPrs } from '@shared/pr';
import type { Handlers } from '@renderer/state/keyboard';

/*
 * Review mode as the task sidebar shows it: useReviewMode's `reviewMode` on
 * the real mode store (`reviewMode`'s machine), with main's IPC and what the
 * PR cache reads as stand-ins, read again on every look as a render would.
 * What entering, a mode arriving or ending, a push, and the jumps do to the
 * sidebar's view and the editor's. Each test has its own task: the mode store
 * is the module's one.
 */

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
    /** History's commits for a range, as useRangeCommits reads them. */
    commitsOf: vi.fn((_range: unknown) => prCommits),
    openFileAt: vi.fn(),
  };
});

vi.mock('@renderer/features/editor/openFileAt', () => ({ openFileAt: h.openFileAt }));

const { reviewKeys, reviewMode } = await import('../useReviewMode');
const { reviewSurface } = await import('../reviewSurface');
const { initialView } = await import('../taskSidebar');
const { useReviewModes, modeOf, reviewCommands } = await import('@renderer/features/review');
const { commands } = await import('@renderer/state/keyboard');
const { commitsOf, openFileAt, prCommits } = h;

/** A sidebar view (sidebarState's TabView). */
type TabView = Parameters<ReturnType<typeof reviewMode>['onPickView']>[0];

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

function setup(initial: { sidebarView?: TabView | 'details'; view?: View } = {}) {
  const state = {
    sidebarView: initial.sidebarView ?? ('files' as TabView | 'details'),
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
    layout: {
      groups: [{ tabs: [] as string[], active: null as string | null, preview: null }],
      focused: 0,
    },
  };
  const sidebar = {
    currentView: () => state.sidebarView,
    showView: vi.fn((s: TabView) => {
      state.sidebarView = s;
    }),
    openFile: vi.fn(),
    openEditor: vi.fn(),
  };
  // The sidebar's boot module wires the surface once the task opens.
  const leave = useReviewModes.getState().attach(task.id, reviewSurface(ws as never, sidebar));
  detaches.push(leave);
  // What the hook reads, read again on every look: each is a render.
  const t = task;
  const read = () => {
    const mode = modeOf(t.id);
    const relevant = (h.prState.relevant[t.id] ?? null) as RelevantPrs | null;
    const reviewAt = (key: { number: number } | null) =>
      key ? ((h.prState.byPr[`github:${key.number}`] ?? null) as PrReview | null) : null;
    const review = reviewAt(reviewKeys.review(t, mode ?? null));
    const current = h.found.byTask[t.id] as Parameters<typeof reviewKeys.ownPr>[1];
    const ownPr = reviewKeys.ownPr(relevant, current);
    return reviewMode(
      {
        taskPrs: { relevant, mode, refresh: () => void h.actions.loadPrs() },
        review,
        ownPr,
        ownReview: reviewAt(reviewKeys.ownReview(t, ownPr)),
        prCommits: h.commitsOf(reviewKeys.commits(review)),
      },
      t,
      ws as never,
      sidebar,
    );
  };
  const hook = {
    get result() {
      return read();
    },
  };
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
  for (const leave of detaches.splice(0)) leave();
  resetWindow();
});

describe('reviewMode: the task’s PRs', () => {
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

describe('reviewMode: entering', () => {
  it('enter puts the task in review mode for the PR at once, and saves it', () => {
    const { hook } = setup();
    hook.result.enter(PR);
    expect(modeOf(task.id)).toEqual(PR);
    expect(api['prReview:setMode']).toHaveBeenCalledWith({ taskId: task.id, pr: PR });
  });

  it('once the mode arrives the sidebar shows Overview and the editor the PR', () => {
    const { hook, ws, sidebar } = setup();
    setMode(null);
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    expect(sidebar.showView).toHaveBeenCalledWith('overview');
    expect(ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
    expect(hook.result.mode).toEqual(PR);
    expect(hook.result.review?.head).toBe('h1');
  });

  it('entering on a view lands there instead of Overview', () => {
    const { hook, sidebar } = setup();
    setMode(null);
    hook.result.enter(PR, 'threads');
    expect(sidebar.showView).toHaveBeenLastCalledWith('threads');
  });

  it('entering another PR with a landing shows that view', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ sidebarView: 'overview' });
    hook.result.enter(PR8, 'threads');
    expect(sidebar.showView).toHaveBeenLastCalledWith('threads');
    expect(ws.showPr).toHaveBeenLastCalledWith(PR8, expect.any(AbortSignal));
  });

  it('entering another PR with no landing keeps the view the sidebar shows', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ sidebarView: 'history' });
    hook.result.enter(PR8);
    expect(sidebar.showView).not.toHaveBeenCalled();
    expect(ws.showPr).toHaveBeenLastCalledWith(PR8, expect.any(AbortSignal));
  });

  it('leaving review mode while its PR loads aborts the show', () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.enter(PR);
    const signal = ws.showPr.mock.calls[0]![1] as AbortSignal | undefined;
    expect(signal?.aborted).toBe(false);
    hook.result.exit();
    expect(signal?.aborted).toBe(true);
  });

  it('switching PR while the first loads aborts the first show', () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.enter(PR);
    hook.result.enter(PR8);
    expect(ws.showPr.mock.calls.map(([pr, signal]) => [pr.number, signal?.aborted])).toEqual([
      [7, true],
      [8, false],
    ]);
  });

  it('leaving the task while its PR loads aborts the show', () => {
    setMode(null);
    const { hook, ws, leave } = setup();
    hook.result.enter(PR);
    leave();
    expect(ws.showPr.mock.calls[0]![1]?.aborted).toBe(true);
  });

  it("a task already in review mode at mount is not switched: it starts on initialView's Overview", () => {
    setMode(PR);
    expect(initialView(task.id)).toBe('overview');
    const { sidebar } = setup({ sidebarView: 'overview' });
    expect(sidebar.showView).not.toHaveBeenCalled();
  });

  it('a mode main settles after mount (unknown, then on) shows Overview', () => {
    const { sidebar } = setup();
    setMode(PR);
    expect(sidebar.showView).toHaveBeenCalledWith('overview');
  });

  it('a push re-points the editor at the new head', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { ws } = setup({
      sidebarView: 'overview',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    expect(ws.showPr).not.toHaveBeenCalled();
    // The review loading at the head shown moves nothing; a push does.
    useReviewModes.getState().headMoved(task.id, { base: 'b1', head: 'h1' });
    expect(ws.showPr).not.toHaveBeenCalled();
    h.prState.byPr['github:7'] = review({ head: 'h2' });
    useReviewModes.getState().headMoved(task.id, { base: 'b1', head: 'h2' });
    expect(ws.showPr).toHaveBeenCalledTimes(1);
  });

  it('a push leaves a commit picked in History alone', () => {
    setMode(PR);
    const { ws } = setup({ sidebarView: 'history', view: { kind: 'commit' } });
    useReviewModes.getState().headMoved(task.id, { base: 'b1', head: 'h2' });
    expect(ws.showPr).not.toHaveBeenCalled();
  });

  it('a commit picked in review mode is left alone', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { ws } = setup({ sidebarView: 'history', view: { kind: 'commit' } });
    expect(ws.showPr).not.toHaveBeenCalled();
    expect(ws.selectView).not.toHaveBeenCalled();
  });
});

describe('reviewMode: exiting', () => {
  it('exit ends the mode at once, saves that, and applies the exit rule', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({
      sidebarView: 'threads',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    hook.result.exit();
    expect(modeOf(task.id)).toBeNull();
    expect(api['prReview:setMode']).toHaveBeenLastCalledWith({ taskId: task.id, pr: null });
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
    expect(sidebar.showView).toHaveBeenCalledWith('files');
  });

  it('when main ends the mode the editor goes back to the working tree and Overview leaves for Files', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { ws, sidebar, state } = setup({
      sidebarView: 'overview',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    setMode(null);
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
    expect(sidebar.showView).toHaveBeenCalledWith('files');
    expect(state.view.kind).toBe('working');
  });

  it("a commit shown when the mode ends goes back to the working tree too (it was one of the PR's)", () => {
    setMode(PR);
    const { ws } = setup({ sidebarView: 'history', view: { kind: 'commit' } });
    setMode(null);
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

describe('reviewMode: navigate', () => {
  const PR_VIEW: View = { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' };

  it('a working note from review mode exits it first, then opens the note', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws, sidebar } = setup({ sidebarView: 'overview', view: PR_VIEW });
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
    const { hook, ws } = setup({ sidebarView: 'history', view: { kind: 'commit' } });
    hook.result.navigate('live', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toBeNull();
    expect(ws.selectView.mock.calls).toEqual([[{ kind: 'working', ref: 'HEAD' }]]);
  });

  it("a commit's note from review mode exits it and shows the commit", () => {
    setMode(PR);
    const { hook, ws } = setup({ sidebarView: 'overview', view: PR_VIEW });
    hook.result.navigate('commit:abc', 'src/a.ts', 'c1');
    expect(modeOf(task.id)).toBeNull();
    expect(ws.selectView).toHaveBeenLastCalledWith({ kind: 'commit', hash: 'abc' });
    expect(ws.revealComment).toHaveBeenCalledWith('src/a.ts', 'c1', 'commit:abc');
  });

  it("a note of the PR's own reveals in the PR's view, staying in the mode", () => {
    setMode(PR);
    const { hook, ws } = setup({ sidebarView: 'overview', view: PR_VIEW });
    hook.result.navigate('pr:github:7', 'src/a.ts', 'c1');
    expect(ws.revealComment).toHaveBeenCalledWith('src/a.ts', 'c1', 'pr:github:7');
    expect(modeOf(task.id)).toEqual(PR);
    expect(api['prReview:setMode']).not.toHaveBeenCalled();
  });

  it("a note of the PR's own from a commit picked in History shows the PR again, called off with the mode", () => {
    setMode(PR);
    const { hook, ws } = setup({ sidebarView: 'history', view: { kind: 'commit' } });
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
    const { hook, ws } = setup({ sidebarView: 'overview', view: PR_VIEW });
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

describe('reviewMode: the surface between renders', () => {
  it('exit then enter at once shows the PR again: the exit is not read off the last render', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws } = setup({
      sidebarView: 'overview',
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
    expect(sidebar.showView.mock.calls).toEqual([['overview'], ['files']]);
  });

  it('a restored commit dropped for the working tree returns to the PR in review mode, and stays there out of it', () => {
    setMode(PR);
    const { state, ws } = setup({ sidebarView: 'history', view: { kind: 'commit' } });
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

describe('reviewMode: expandOn and openFile', () => {
  it('expands on nothing in normal mode, and never on History', () => {
    setMode(null);
    const { hook } = setup();
    expect(hook.result.expandOn('files')).toBe(false);
    setMode(PR);
    expect(hook.result.expandOn('history')).toBe(false);
  });

  it("Files and Overview open the PR's first changed file in tree order, as a preview", () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review({
      files: [{ path: 'src/z.ts' }, { path: 'a.ts' }, { path: 'src/b.ts' }] as never,
    });
    const { hook, sidebar } = setup({ sidebarView: 'overview' });
    expect(hook.result.expandOn('files')).toBe(true);
    expect(sidebar.openFile).toHaveBeenCalledTimes(1);
    expect(sidebar.openFile.mock.calls[0]![1]).toEqual({ preview: true });
  });

  it('with no changed files it expands on the editor as it is', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, sidebar } = setup({ sidebarView: 'overview' });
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
    const { hook } = setup({ sidebarView: 'threads', view: { kind: 'commit' } });
    expect(hook.result.expandOn('threads')).toBe(true);
    expect(openFileAt).toHaveBeenCalledWith(
      'b.ts',
      expect.objectContaining({ startLineNumber: 9, endLineNumber: 12 }),
    );
  });

  it('openFile shows the PR first when the editor is elsewhere, called off with the mode', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ sidebarView: 'files', view: { kind: 'commit' } });
    hook.result.openFile('x.ts');
    expect(ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
    expect(sidebar.openFile).toHaveBeenCalledWith('x.ts', { preview: true });
    hook.result.exit();
    expect(ws.showPr.mock.calls[0]![1]?.aborted).toBe(true);
  });
});

describe('reviewMode: its commands', () => {
  const FILES = [{ path: 'src/z.ts' }, { path: 'a.ts' }, { path: 'src/b.ts' }];
  let stops: (() => void)[] = [];
  /** The commands registered, the sidebar on screen offering `hook`'s answers as RightInspector does. */
  const onScreen = (hook: { result: { handlers: Handlers } }) => {
    stops = [commands.register(reviewCommands), commands.offer(() => hook.result.handlers)];
  };
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
  });

  it('each is inert outside review mode', () => {
    setMode(null);
    const { hook } = setup();
    onScreen(hook);
    expect(reviewCommands.filter((c) => commands.run(c.id, null))).toEqual([]);
  });

  it('review.nextFile opens the next changed file after the active one, in tree order, and wraps', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review({ files: FILES as never });
    const { hook, ws, sidebar } = setup({ sidebarView: 'files' });
    onScreen(hook);
    ws.layout.groups[0]!.active = 'src/b.ts';
    expect(commands.run('review.nextFile', null)).toBe(true);
    ws.layout.groups[0]!.active = 'src/z.ts';
    commands.run('review.nextFile', null);
    commands.run('review.prevFile', null);
    expect(sidebar.openFile.mock.calls.map(([path]) => path)).toEqual([
      'src/z.ts',
      'a.ts',
      'src/b.ts',
    ]);
  });

  it('the file steps are inert with no changed files', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook } = setup({ sidebarView: 'files' });
    onScreen(hook);
    expect(commands.run('review.nextFile', null)).toBe(false);
  });

  it('review.exit ends the mode', () => {
    setMode(PR);
    const { hook } = setup({ sidebarView: 'files' });
    onScreen(hook);
    expect(commands.run('review.exit', null)).toBe(true);
    expect(modeOf(task.id)).toBeNull();
  });
});

describe('reviewMode: onPickView', () => {
  it('leaving History from a commit: the working tree in normal mode, the PR in review mode', () => {
    setMode(null);
    const normal = setup({ sidebarView: 'history', view: { kind: 'commit' } });
    normal.hook.result.onPickView('files');
    expect(normal.ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });

    setMode(PR);
    const reviewing = setup({ sidebarView: 'history', view: { kind: 'commit' } });
    reviewing.hook.result.onPickView('files');
    expect(reviewing.ws.showPr).toHaveBeenCalledWith(PR, expect.any(AbortSignal));
  });

  it('going to History, or from a non-commit view, changes nothing', () => {
    setMode(null);
    const { hook, ws } = setup({ sidebarView: 'files', view: { kind: 'commit' } });
    ws.selectView.mockClear();
    hook.result.onPickView('history');
    expect(ws.selectView).not.toHaveBeenCalled();
  });
});

describe("reviewMode: the branch's own PR", () => {
  const relevant = (n: number) =>
    ({
      from: [{ provider: 'github', number: n, title: `PR ${n}`, additions: 3, deletions: 1 }],
      into: [],
      linked: [],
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
      linked: [],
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
    expect(hook.result.own).toBeNull();
  });

  it("in review mode History has no PR row, and lists the PR's commits", () => {
    setMode(PR, relevant(7));
    h.prState.byPr['github:7'] = review();
    const { hook } = setup({ sidebarView: 'overview' });
    expect(hook.result.historyPr).toBeNull();
    expect(hook.result.commits).toBe(prCommits);
    expect(commitsOf).toHaveBeenLastCalledWith({ base: 'b1', head: 'h1' });
  });

  it('in normal mode there are no PR commits', () => {
    setMode(null);
    const { hook } = setup();
    expect(hook.result.commits).toBeNull();
    expect(commitsOf).toHaveBeenLastCalledWith(null);
  });
});

describe('initialView', () => {
  it('Overview for a task the store knows is in review mode, else Files', () => {
    expect(initialView(task.id)).toBe('files');
    setMode(null);
    expect(initialView(task.id)).toBe('files');
    setMode(PR);
    expect(initialView(task.id)).toBe('overview');
  });
});
