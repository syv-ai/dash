import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { DiffComment, FileChange, PrReview, PrReviewThread } from '@shared/types';
import type { WorkspaceGitStatus, WorkspaceHost } from '../workspace';

/*
 * What the sidebar reads of a task's editor workspace: the working files it
 * lists from git's status, the tree's badges and the counts per scope. Git,
 * the comments and the reviews reach it through the workspace's port: here
 * the test's. What the workspace does is the store's (`workspace.test.ts`).
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const h = vi.hoisted(() => ({
  /** The task `cwd` is the worktree of. */
  task: { id: 't1', projectId: 'p1' } as { id: string; projectId: string } | null,
  gitStatus: null as { files: unknown[]; headSha: string | null } | null,
  /** The view the store holds for the workspace. */
  picked: { kind: 'working', ref: 'HEAD' } as unknown,
  byFile: {} as Record<string, unknown[]>,
  byPr: {} as Record<string, unknown>,
  useEditorViewData: vi.fn(() => ({})),
  tabs: { layout: { groups: [{ tabs: [], active: null, preview: null }], focused: 0 } },
}));

vi.mock('@renderer/state/projects', () => ({
  useProjects: <T>(sel: (s: object) => T) => sel({}),
  selectTaskByPath: () => h.task,
  selectProjectHasGit: () => true,
}));
vi.mock('../editorTabsStore', () => ({
  selectLayout: () => (s: typeof h.tabs) => s.layout,
  useEditorTabs: Object.assign(<T>(sel: (s: typeof h.tabs) => T) => sel(h.tabs), {
    getState: () => h.tabs,
  }),
}));
vi.mock('../data/useEditorViewData', () => ({ useEditorViewData: h.useEditorViewData }));
vi.mock('../workspace', () => ({
  editorWorkspace: {},
  useWorkspace: <T>(sel: (s: object) => T) =>
    sel({ current: { key: 't1', picked: h.picked, revealCommentId: null } }),
  useWorkspaceHost: <T>(read: (host: unknown) => T) => read(host()),
}));

const { useEditorWorkspace } = await import('../useEditorWorkspace');

/** The port, over what the test holds: the open task is t1, in /w. */
function host(): WorkspaceHost {
  const byPr = h.byPr as Record<string, PrReview>;
  return {
    gitStatus: (cwd) => (cwd === '/w' ? (h.gitStatus as WorkspaceGitStatus | null) : null),
    commentsByFile: (taskId) =>
      taskId === 't1' ? (h.byFile as Record<string, DiffComment[]>) : NONE,
    scopeOf: (view) =>
      view.kind === 'pr'
        ? `pr:${view.provider}:${view.number}`
        : view.kind === 'commit'
          ? `commit:${view.hash}`
          : 'live',
    // Stand-ins for the comments' and the review's own rules.
    countsByScope: (byFile) => {
      const counts = new Map<string, number>();
      for (const c of Object.values(byFile).flat()) {
        if (!c.sent) counts.set(c.viewScope, (counts.get(c.viewScope) ?? 0) + 1);
      }
      return counts;
    },
    reviewOf: (_projectId, _cwd, { provider, number }) => byPr[`${provider}:${number}`] ?? null,
    unresolved: (r) => r.threads.filter((t) => !t.resolved),
    pruneComments: () => {},
    loadReview: () => Promise.reject(new Error('not in this test')),
    viewDropped: () => {},
    subscribe: () => () => {},
  };
}
const NONE = {};

const render = () =>
  renderHook(() =>
    useEditorWorkspace({
      tabsKey: 't1',
      cwd: '/w',
      projectId: 'p1',
      editorOpen: true,
      historyShown: false,
    }),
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
  revision: 1,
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
  h.picked = { kind: 'working', ref: 'HEAD' };
  h.byFile = {};
  h.byPr = {};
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
    const [cwd, view, workingFiles, headSha, git] = h.useEditorViewData.mock
      .lastCall as unknown as unknown[];
    expect([cwd, view, git]).toEqual(['/w', { kind: 'working', ref: 'HEAD' }, true]);
    expect(workingFiles).toBe(files);
    expect(headSha).toBe('abc');
  });

  it('takes nothing of the open task in a folder that is not its worktree', () => {
    h.task = { id: 'other', projectId: 'p1' };
    h.gitStatus = { files: [{ path: 'a.ts' }], headSha: 'abc' };
    h.byFile = { 'a.ts': [comment()] };
    const ws = render().result;
    const [, , workingFiles, headSha] = h.useEditorViewData.mock.lastCall as unknown as unknown[];
    expect(workingFiles).toEqual([]);
    expect(headSha).toBeNull();
    expect(ws.activeTaskId).toBeNull();
    expect(ws.badgeCounts.size).toBe(0);
    expect(ws.commentCountByScope.size).toBe(0);
  });

  it('shows a PR’s view live when the checkout is at its head', () => {
    h.picked = PR_VIEW;
    const hook = renderHook(() =>
      useEditorWorkspace({
        tabsKey: 't1',
        cwd: '/w',
        projectId: 'p1',
        editorOpen: true,
        historyShown: false,
        prLive: true,
      }),
    );
    expect(hook.result.view).toEqual({ ...PR_VIEW, live: true });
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
    h.picked = PR_VIEW;
    const { badgeCounts } = render().result;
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
});
