import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { PrRef, PrReview, PrReviewThread, RelevantPrs } from '@shared/types';

/*
 * Review mode's state machine as the task sidebar drives it (useReviewMode
 * with useTaskPrs), pinned before 10.3 moves it into a store: what entering,
 * a mode arriving or ending, a push, and the jumps do to the sidebar's view
 * and the editor's. The stores are stand-ins: their state is set by the test
 * and re-rendered, as a Zustand change would.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const h = vi.hoisted(() => {
  const prState = {
    prs: {} as Record<string, { relevant: unknown; mode: unknown }>,
    byPr: {} as Record<string, unknown>,
  };
  const gitState = { prByTask: {} as Record<string, unknown[]> };
  const actions = {
    setMode: vi.fn(),
    load: vi.fn(async () => {}),
    loadPrs: vi.fn(async () => {}),
  };
  const prCommits = { commits: [], loading: false };
  return {
    prState,
    gitState,
    actions,
    prCommits,
    usePrCommits: vi.fn(() => prCommits),
    openFileAt: vi.fn(),
  };
});

vi.mock('@renderer/features/review/prReviewStore', () => ({
  prKey: (provider: string, number: number) => `${provider}:${number}`,
  usePrReviews: Object.assign(<T>(sel: (s: typeof h.prState) => T) => sel(h.prState), {
    getState: () => ({ ...h.prState, ...h.actions }),
  }),
}));
vi.mock('@renderer/features/git/gitStore', () => ({
  useGit: <T>(sel: (s: typeof h.gitState) => T) => sel(h.gitState),
  useTaskBranch: (t: { branch: string }) => t.branch,
}));
vi.mock('@renderer/features/editor/data/usePrCommits', () => ({ usePrCommits: h.usePrCommits }));
vi.mock('@renderer/features/editor/openFileAt', () => ({ openFileAt: h.openFileAt }));

const { useReviewMode, initialSegment } = await import('../useReviewMode');
const { usePrCommits, openFileAt, prCommits } = h;

/** A sidebar view (sidebarState's CodeSegment). */
type CodeSegment = Parameters<ReturnType<typeof useReviewMode>['onSegment']>[0];

const task = { id: 't1', branch: 'feat', path: '/w', projectId: 'p1' };
const PR: PrRef = { provider: 'github', number: 7 } as PrRef;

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
  const ws = {
    get view() {
      return state.view;
    },
    selectView: vi.fn((v: View) => {
      state.view = v;
    }),
    showPr: vi.fn(async (pr: PrRef) => {
      const r = h.prState.byPr[`${pr.provider}:${pr.number}`] as PrReview | undefined;
      state.view = {
        kind: 'pr',
        provider: pr.provider,
        number: pr.number,
        base: r?.base ?? '',
        head: r?.head ?? '',
      };
    }),
    navigateToComment: vi.fn(),
  };
  const sidebar = {
    get segment() {
      return state.segment;
    },
    showSegment: vi.fn((s: CodeSegment) => {
      state.segment = s;
    }),
    openFile: vi.fn(),
    openEditor: vi.fn(),
  };
  const hook = renderHook(() =>
    useReviewMode(task, { ...ws, view: state.view } as never, {
      ...sidebar,
      segment: state.segment,
    }),
  );
  return { hook, ws, sidebar, state };
}

/** Main settles the task's mode (as a `prs:changed` reload would). */
function setMode(mode: PrRef | null, relevant: RelevantPrs | null = null) {
  h.prState.prs.t1 = { relevant, mode };
}

beforeEach(() => {
  h.prState.prs = {};
  h.prState.byPr = {};
  h.gitState.prByTask = {};
  vi.clearAllMocks();
});
afterEach(() => unmountAll());

describe('useTaskPrs (through useReviewMode)', () => {
  it('asks main for the task’s PRs on mount, and the mode is unknown until it answers', () => {
    const { hook } = setup();
    expect(h.actions.loadPrs).toHaveBeenCalledWith('t1');
    expect(hook.result.mode).toBeNull();
    expect(hook.result.relevant).toBeNull();
  });

  it('refreshPrs lists again', () => {
    const { hook } = setup();
    hook.result.refreshPrs();
    expect(h.actions.loadPrs).toHaveBeenCalledTimes(2);
  });

  it("lists again when the branch's own PRs change", () => {
    const { hook } = setup();
    h.gitState.prByTask.t1 = [{ number: 1, state: 'open' }];
    hook.rerender();
    expect(h.actions.loadPrs).toHaveBeenCalledTimes(2);
  });
});

describe('useReviewMode: entering', () => {
  it('enter asks the store to set the mode for the task', () => {
    const { hook } = setup();
    hook.result.enter(PR);
    expect(h.actions.setMode).toHaveBeenCalledWith('t1', { provider: 'github', number: 7 });
  });

  it('once the mode arrives the sidebar shows Overview and the editor the PR', () => {
    const { hook, ws, sidebar } = setup();
    setMode(null);
    hook.rerender();
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    hook.rerender();
    expect(sidebar.showSegment).toHaveBeenCalledWith('overview');
    expect(ws.showPr).toHaveBeenCalledWith(PR);
    expect(hook.result.mode).toEqual(PR);
    expect(hook.result.review?.head).toBe('h1');
  });

  it('entering on a view lands there instead of Overview', () => {
    const { hook, sidebar } = setup();
    setMode(null);
    hook.rerender();
    hook.result.enter(PR, 'threads');
    setMode(PR);
    hook.rerender();
    expect(sidebar.showSegment).toHaveBeenLastCalledWith('threads');
  });

  it("a task already in review mode at mount is not switched: it starts on initialSegment's Overview", () => {
    setMode(PR);
    expect(initialSegment('t1')).toBe('overview');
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
    h.prState.byPr['github:7'] = review({ head: 'h2' });
    hook.rerender();
    expect(ws.showPr).toHaveBeenCalledTimes(1);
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
  it('exit clears the mode in the store', () => {
    setMode(PR);
    const { hook } = setup({ segment: 'overview' });
    hook.result.exit();
    expect(h.actions.setMode).toHaveBeenCalledWith('t1', null);
  });

  it('when the mode ends the editor goes back to the working tree and Overview leaves for Files', () => {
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
  it('a note outside the PR ends the mode first and jumps once the exit has moved the editor', () => {
    setMode(PR);
    h.prState.byPr['github:7'] = review();
    const { hook, ws, sidebar } = setup({
      segment: 'overview',
      view: { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' },
    });
    hook.result.navigate('working', 'src/a.ts', 'c1');
    expect(h.actions.setMode).toHaveBeenCalledWith('t1', null);
    expect(ws.navigateToComment).not.toHaveBeenCalled();
    expect(sidebar.openEditor).toHaveBeenCalledTimes(1);
    setMode(null);
    hook.rerender();
    expect(ws.selectView).toHaveBeenCalledWith({ kind: 'working', ref: 'HEAD' });
    expect(ws.navigateToComment).toHaveBeenCalledWith('working', 'src/a.ts', 'c1');
    const exitAt = ws.selectView.mock.invocationCallOrder[0]!;
    expect(ws.navigateToComment.mock.invocationCallOrder[0]!).toBeGreaterThan(exitAt);
  });

  it("a note of the PR's own jumps at once, staying in the mode", () => {
    setMode(PR);
    const { hook, ws } = setup({ segment: 'overview' });
    hook.result.navigate('pr:github:7', 'src/a.ts', 'c1');
    expect(ws.navigateToComment).toHaveBeenCalledWith('pr:github:7', 'src/a.ts', 'c1');
    expect(h.actions.setMode).not.toHaveBeenCalled();
  });

  it('out of review mode it jumps at once', () => {
    setMode(null);
    const { hook, ws } = setup();
    hook.result.navigate('working', 'a', 'c');
    expect(ws.navigateToComment).toHaveBeenCalled();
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

  it('openFile shows the PR first when the editor is elsewhere', () => {
    setMode(PR);
    const { hook, ws, sidebar } = setup({ segment: 'files', view: { kind: 'commit' } });
    hook.result.openFile('x.ts');
    expect(ws.showPr).toHaveBeenCalledWith(PR);
    expect(sidebar.openFile).toHaveBeenCalledWith('x.ts', { preview: true });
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
    expect(reviewing.ws.showPr).toHaveBeenCalledWith(PR);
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

  it('loads its review once if nothing has, and offers it to History in normal mode', () => {
    setMode(null, relevant(9));
    const { hook } = setup();
    expect(h.actions.load).toHaveBeenCalledWith('p1', '/w', 9);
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
    expect(h.actions.load).toHaveBeenCalledTimes(1);
    expect(hook.result.historyPr).toMatchObject({ body: 'b', threads: 1 });
  });

  it("History's row enters review mode for it", () => {
    setMode(null, relevant(9));
    const { hook } = setup();
    hook.result.historyPr!.onOpen();
    expect(h.actions.setMode).toHaveBeenCalledWith('t1', { provider: 'github', number: 9 });
  });

  it('before the relevant listing, an open PR the lookup found stands in', () => {
    setMode(null);
    h.gitState.prByTask.t1 = [{ provider: 'github', number: 4, title: 'x', state: 'open' }];
    const { hook } = setup();
    expect(hook.result.own?.number).toBe(4);
    h.gitState.prByTask.t1 = [{ provider: 'github', number: 4, title: 'x', state: 'merged' }];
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
    expect(initialSegment('t1')).toBe('files');
    setMode(null);
    expect(initialSegment('t1')).toBe('files');
    setMode(PR);
    expect(initialSegment('t1')).toBe('overview');
  });
});
