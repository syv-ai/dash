import { beforeEach, describe, expect, it } from 'vitest';
import type { DiffComment } from '@shared/diffComments';
import type { PrReview, PrReviewThread } from '@shared/pr';
import type { EditorView } from '../types';
import type { WorkspaceHost } from '../workspace';
import { fileBadges, shownView } from '../workspaceView';

/*
 * What the sidebar reads of a task's editor workspace beyond the store: the
 * view shown and the tree's badges. The comments and the reviews reach it
 * through the workspace's port: here the test's. What the workspace does is
 * the store's (`workspace.test.ts`).
 */

const h = { byFile: {} as Record<string, DiffComment[]>, byPr: {} as Record<string, PrReview> };

/** The port, over what the test holds. */
function host(): WorkspaceHost {
  const byPr = h.byPr;
  return {
    gitStatus: () => null,
    commentsByFile: () => h.byFile,
    scopeOf: (view) =>
      view.kind === 'pr'
        ? `pr:${view.provider}:${view.number}`
        : view.kind === 'commit'
          ? `commit:${view.hash}`
          : 'live',
    countsByScope: () => new Map(),
    // A stand-in for the review's own rule.
    reviewOf: (_projectId, _cwd, { provider, number }) => byPr[`${provider}:${number}`] ?? null,
    unresolved: (r) => r.threads.filter((t) => !t.resolved),
    pruneComments: () => {},
    loadReview: () => Promise.reject(new Error('not in this test')),
    viewDropped: () => {},
    subscribe: () => () => {},
  };
}

const badges = (view: EditorView = { kind: 'working', ref: 'HEAD' }) =>
  fileBadges(host(), view, h.byFile, view.kind === 'pr' ? host().reviewOf('p1', '/w', view) : null);

let nextId = 0;
const comment = (over: Partial<DiffComment> = {}) =>
  ({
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
  }) as DiffComment;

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
  h.byFile = {};
  h.byPr = {};
});

describe('workspaceView', () => {
  it('shows a PR’s view live when the checkout is at its head, and not when it is not', () => {
    expect(shownView(PR_VIEW, true)).toEqual({ ...PR_VIEW, live: true });
    expect(shownView({ ...PR_VIEW, live: true }, false)).toEqual({ ...PR_VIEW, live: false });
    const working: EditorView = { kind: 'working', ref: 'HEAD' };
    expect(shownView(working, true)).toBe(working);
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
    expect([...badges()]).toEqual([
      ['a.ts', { comments: 2, threads: 0, firstComment: 'c2', commentKind: 'note' }],
    ]);
  });

  it("adds a PR view's unresolved threads to its files' badges", () => {
    h.byPr = {
      'github:7': review({ threads: [thread('a.ts'), thread('a.ts', true), thread('b.ts')] }),
    };
    h.byFile = { 'a.ts': [comment({ viewScope: 'pr:github:7', kind: 'comment' })] };
    const badgeCounts = badges(PR_VIEW);
    expect(badgeCounts.get('a.ts')).toEqual({
      comments: 1,
      threads: 1,
      firstComment: 'c1',
      commentKind: 'comment',
    });
    expect(badgeCounts.get('b.ts')).toEqual({ comments: 0, threads: 1 });
  });
});
