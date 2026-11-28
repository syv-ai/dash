import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { DiffComment, FileChange, PrReview, PrReviewThread } from '@shared/types';

/*
 * What the editor's workspace makes of the task's git status, its comments
 * and the PR's review: the working files it lists, the tree's badges, the
 * counts per scope, the comment store's upkeep, and the jumps to a PR's view
 * or a comment. Pinned before those three reach it as arguments (6.8).
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const h = vi.hoisted(() => {
  const layout = { groups: [{ tabs: [], active: null, preview: null }], focused: 0 };
  return {
    /** The task `cwd` is the worktree of. */
    task: { id: 't1', projectId: 'p1' } as { id: string; projectId: string } | null,
    gitStatus: null as { files: unknown[]; headSha: string | null } | null,
    byFile: {} as Record<string, unknown[]>,
    byPr: {} as Record<string, unknown>,
    loadForTask: vi.fn(async () => {}),
    prune: vi.fn(async () => {}),
    loadReview: vi.fn(),
    data: {
      changedFiles: [],
      changedFilesLoading: false,
      repoPaths: [] as string[],
      repoPathsLoading: false,
      repoDirs: [],
      repoIgnored: { files: [], dirs: [] },
      settled: false,
      commits: [],
      commitsLoading: false,
    },
    useEditorViewData: vi.fn(),
    tabs: { layout, load: vi.fn(), open: vi.fn(), retain: vi.fn() },
    toastError: vi.fn(),
  };
});

vi.mock('@renderer/state/projects', () => ({
  useProjects: <T>(sel: (s: object) => T) => sel({}),
  selectTaskByPath: () => h.task,
  selectProjectHasGit: () => true,
}));
vi.mock('@renderer/features/git/gitStore', () => ({
  useGit: <T>(sel: (s: { gitStatus: typeof h.gitStatus }) => T) => sel({ gitStatus: h.gitStatus }),
}));
vi.mock('@renderer/features/comments/commentsStore', () => ({
  useCommentsStore: Object.assign(
    <T>(sel: (s: { byFile: typeof h.byFile }) => T) => sel({ byFile: h.byFile }),
    { getState: () => ({ loadForTask: h.loadForTask, prune: h.prune }) },
  ),
}));
vi.mock('@renderer/features/review/prReviewStore', () => ({
  prKey: (provider: string, number: number) => `${provider}:${number}`,
  usePrReviews: Object.assign(
    <T>(sel: (s: { byPr: typeof h.byPr }) => T) => sel({ byPr: h.byPr }),
    {
      getState: () => ({ byPr: h.byPr, load: h.loadReview }),
    },
  ),
}));
vi.mock('../editorTabsStore', () => ({
  selectLayout: () => (s: typeof h.tabs) => s.layout,
  useEditorTabs: Object.assign(<T>(sel: (s: typeof h.tabs) => T) => sel(h.tabs), {
    getState: () => h.tabs,
  }),
}));
vi.mock('../data/useEditorViewData', () => ({ useEditorViewData: h.useEditorViewData }));
vi.mock('../data/viewPersistence', () => ({
  readStoredView: () => null,
  writeStoredView: vi.fn(),
}));
vi.mock('../models', () => ({ isDirty: () => false, workingUri: (p: string) => p }));
vi.mock('@renderer/platform', () => ({ toast: { error: h.toastError } }));

const { useEditorWorkspace } = await import('../useEditorWorkspace');

type Args = Parameters<typeof useEditorWorkspace>[0];

/** What the workspace is given of git, comments and reviews. */
const sources = (): Partial<Args> => ({});

const render = (over: Partial<Args> = {}) =>
  renderHook(() =>
    useEditorWorkspace({
      tabsKey: 't1',
      cwd: '/w',
      openTaskId: 't1',
      projectId: 'p1',
      editorOpen: true,
      historyShown: false,
      target: null,
      ...sources(),
      ...over,
    } as Args),
  );

let nextId = 0;
const comment = (over: Partial<DiffComment> = {}): DiffComment => ({
  id: `c${++nextId}`,
  taskId: 't1',
  filePath: 'a.ts',
  startLine: 1,
  endLine: 1,
  text: '',
  sent: false,
  viewScope: 'live',
  side: 'RIGHT',
  replyTo: null,
  commit: null,
  author: 'user',
  kind: 'note',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  ...over,
});

const thread = (path: string, resolved = false): PrReviewThread =>
  ({
    id: `${path}:${resolved}`,
    path,
    line: 1,
    resolved,
    comments: [],
  }) as unknown as PrReviewThread;

const review = (over: Partial<PrReview> = {}): PrReview =>
  ({ provider: 'github', number: 7, base: 'b1', head: 'h1', threads: [], ...over }) as PrReview;

const PR_VIEW = { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' } as const;

beforeEach(() => {
  nextId = 0;
  h.task = { id: 't1', projectId: 'p1' };
  h.gitStatus = null;
  h.byFile = {};
  h.byPr = {};
  h.data = { ...h.data, repoPaths: [], repoPathsLoading: false };
  h.useEditorViewData.mockImplementation(() => h.data);
  h.loadReview.mockResolvedValue({ ok: false, error: 'offline' });
});
afterEach(() => {
  unmountAll();
  vi.clearAllMocks();
});

describe('useEditorWorkspace', () => {
  it("lists the task's working files and head from its git status", () => {
    const files = [{ path: 'a.ts' }] as FileChange[];
    h.gitStatus = { files, headSha: 'abc' };
    render();
    const [cwd, view, workingFiles, headSha, git] = h.useEditorViewData.mock.lastCall!;
    expect([cwd, view, git]).toEqual(['/w', { kind: 'working', ref: 'HEAD' }, true]);
    expect(workingFiles).toBe(files);
    expect(headSha).toBe('abc');
  });

  it('takes nothing of the open task in a folder that is not its worktree', () => {
    h.task = { id: 'other', projectId: 'p1' };
    h.gitStatus = { files: [{ path: 'a.ts' }], headSha: 'abc' };
    h.byFile = { 'a.ts': [comment()] };
    h.data = { ...h.data, repoPaths: ['a.ts'] };
    const ws = render().result;
    const [, , workingFiles, headSha] = h.useEditorViewData.mock.lastCall!;
    expect(workingFiles).toEqual([]);
    expect(headSha).toBeNull();
    expect(ws.activeTaskId).toBeNull();
    expect(ws.badgeCounts.size).toBe(0);
    expect(ws.commentCountByScope.size).toBe(0);
    expect(h.loadForTask).not.toHaveBeenCalled();
    expect(h.prune).not.toHaveBeenCalled();
  });

  it("loads the active task's comments once", () => {
    const hook = render();
    hook.rerender();
    expect(h.loadForTask.mock.calls).toEqual([['t1']]);
  });

  it('prunes comments on paths that are gone, once the repo paths are known', () => {
    h.data = { ...h.data, repoPathsLoading: true };
    const hook = render();
    expect(h.prune).not.toHaveBeenCalled();
    h.data = { ...h.data, repoPaths: ['a.ts', 'b.ts'], repoPathsLoading: false };
    hook.rerender();
    expect(h.prune.mock.calls).toEqual([[new Set(['a.ts', 'b.ts'])]]);
  });

  it("badges each file with the view's notes and comments needing attention", () => {
    h.byFile = {
      'a.ts': [
        comment({ startLine: 9 }),
        comment({ startLine: 2 }),
        comment({ sent: true }),
        comment({ viewScope: 'commit:abc' }),
      ],
      'b.ts': [comment({ viewScope: 'commit:abc' })],
    };
    const { badgeCounts } = render().result;
    expect([...badgeCounts]).toEqual([
      ['a.ts', { comments: 2, threads: 0, firstComment: 'c2', commentKind: 'note' }],
    ]);
  });

  it("adds a PR view's unresolved threads to its files' badges", () => {
    h.byPr = {
      'github:7': review({ threads: [thread('a.ts'), thread('a.ts', true), thread('b.ts')] }),
    };
    h.byFile = { 'a.ts': [comment({ viewScope: 'pr:github:7', kind: 'comment' })] };
    const { badgeCounts } = render({ target: { filePath: '', initialView: PR_VIEW } }).result;
    expect(badgeCounts.get('a.ts')).toEqual({
      comments: 1,
      threads: 1,
      firstComment: 'c1',
      commentKind: 'comment',
    });
    expect(badgeCounts.get('b.ts')).toEqual({ comments: 0, threads: 1 });
  });

  it('counts the comments needing attention per scope', () => {
    h.byFile = {
      'a.ts': [comment(), comment({ sent: true }), comment({ viewScope: 'commit:abc' })],
      'b.ts': [comment()],
    };
    expect([...render().result.commentCountByScope]).toEqual([
      ['live', 2],
      ['commit:abc', 1],
    ]);
  });

  describe('showPr', () => {
    it("shows the PR's view at the head its review was loaded at", async () => {
      h.byPr = { 'github:7': review() };
      const hook = render();
      await expect(hook.result.showPr({ provider: 'github', number: 7 })).resolves.toBe(true);
      expect(hook.result.view).toEqual(PR_VIEW);
      expect(h.loadReview).not.toHaveBeenCalled();
    });

    it('loads a review it does not have first', async () => {
      h.loadReview.mockResolvedValue({ ok: true, review: review({ head: 'h2' }) });
      const hook = render();
      await expect(hook.result.showPr({ provider: 'github', number: 7 })).resolves.toBe(true);
      expect(h.loadReview).toHaveBeenCalledWith('p1', '/w', 7);
      expect(hook.result.view).toEqual({ ...PR_VIEW, head: 'h2' });
    });

    it('says so, and keeps the view, when the review cannot be loaded', async () => {
      const hook = render();
      await expect(hook.result.showPr({ provider: 'github', number: 7 })).resolves.toBe(false);
      expect(h.toastError).toHaveBeenCalledWith('Could not load PR #7: offline');
      expect(hook.result.view.kind).toBe('working');
    });

    it('does nothing without a project', async () => {
      const hook = render({ projectId: null });
      await expect(hook.result.showPr({ provider: 'github', number: 7 })).resolves.toBe(false);
      expect(h.loadReview).not.toHaveBeenCalled();
    });
  });

  describe('navigateToComment', () => {
    const settle = () => new Promise((r) => setTimeout(r, 0));

    it("switches to a commit comment's view, opens its file and asks for the reveal", async () => {
      const hook = render();
      hook.result.navigateToComment('commit:abc', 'a.ts', 'c1');
      await settle();
      expect(hook.result.view).toEqual({ kind: 'commit', hash: 'abc' });
      expect(h.tabs.open).toHaveBeenCalledWith('t1', 'a.ts', undefined);
      expect(hook.result.revealCommentId).toBe('c1');
      hook.result.clearRevealComment();
      expect(hook.result.revealCommentId).toBeNull();
    });

    it('returns to the working tree for a live comment', async () => {
      const hook = render({
        target: { filePath: '', initialView: { kind: 'commit', hash: 'abc' } },
      });
      hook.result.navigateToComment('live', 'a.ts', 'c1');
      await settle();
      expect(hook.result.view).toEqual({ kind: 'working', ref: 'HEAD' });
    });

    it("shows a PR draft's PR first, and stays put when it cannot", async () => {
      const hook = render();
      hook.result.navigateToComment('pr:github:7', 'a.ts', 'c1');
      await settle();
      expect(h.tabs.open).not.toHaveBeenCalled();
      expect(hook.result.revealCommentId).toBeNull();

      h.byPr = { 'github:7': review() };
      hook.rerender();
      hook.result.navigateToComment('pr:github:7', 'a.ts', 'c1');
      await settle();
      expect(hook.result.view).toEqual(PR_VIEW);
      expect(hook.result.revealCommentId).toBe('c1');
    });
  });
});
