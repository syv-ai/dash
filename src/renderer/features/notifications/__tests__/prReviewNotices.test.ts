import { describe, it, expect } from 'vitest';
import type { PrReview, PrReviewComment, PrReviewThread } from '@shared/pr';
import { FORGE_CAPABILITIES } from '@shared/forgeCapabilities';
import { unresolvedThreads } from '@renderer/features/review';
import { newReviewComments as lookAt } from '../prReviewNotices';

const newReviewComments = (seen: Parameters<typeof lookAt>[0], r: PrReview) =>
  lookAt(seen, r, unresolvedThreads(r));

const thread = (
  id: string,
  commentIds: string[],
  over: Partial<PrReviewThread> = {},
): PrReviewThread => ({
  id,
  path: 'src/a.ts',
  line: 12,
  startLine: null,
  side: 'RIGHT',
  isOutdated: false,
  resolved: false,
  comments: commentIds.map((c) => ({
    id: c,
    author: 'rev',
    body: `body ${c}`,
    createdAt: '',
    url: '',
    authorUrl: null,
    reactions: [],
    byViewer: false,
    byBot: false,
  })),
  ...over,
});
const review = (
  number: number,
  threads: PrReviewThread[],
  conversation: PrReviewComment[] = [],
): PrReview => ({
  provider: 'github',
  capabilities: FORGE_CAPABILITIES.github,
  number,
  title: 't',
  body: '',
  url: `https://github.com/o/r/pull/${number}`,
  viewerIsAuthor: false,
  viewerIsRequestedReviewer: false,
  viewerIsAssignee: false,
  viewerCommented: false,
  verdicts: ['comment'],
  base: 'b',
  head: 'h',
  threads,
  conversation,
  author: 'a',
  authorUrl: null,
  createdAt: '',
  lastActivityAt: '',
  state: 'open',
  baseRef: 'main',
  headRef: 'feat',
  commits: 1,
  behindBase: 0,
  reviewers: [],
  assignees: [],
  issues: [],
  viewerReview: null,
  checks: [],
  checksIncomplete: false,
  files: [],
});

const said = (id: string): PrReviewComment => ({
  ...thread('_', [id]).comments[0]!,
  author: 'lead',
});

describe('newReviewComments', () => {
  it('stays quiet the first time it sees a PR, and remembers its comments', () => {
    const r = newReviewComments(undefined, review(4, [thread('T1', ['a', 'b'])]));
    expect(r.threads).toEqual([]);
    expect(r.count).toBe(0);
    expect(r.next).toEqual({ pr: 4, ids: ['a', 'b'], conversation: [] });
  });

  it('reports threads with comments not seen before', () => {
    const seen = { pr: 4, ids: ['a'] };
    const t1 = thread('T1', ['a', 'b']);
    const t2 = thread('T2', ['c']);
    const t3 = thread('T3', ['a']);
    const r = newReviewComments(seen, review(4, [t1, t2, t3]));
    expect(r.threads).toEqual([t1, t2]);
    expect(r.count).toBe(2);
    expect(r.next).toEqual({ pr: 4, ids: ['a', 'b', 'c'], conversation: [] });
  });

  it('treats a different PR on the branch as a first look', () => {
    const r = newReviewComments({ pr: 3, ids: ['x'] }, review(4, [thread('T1', ['a'])]));
    expect(r.count).toBe(0);
    expect(r.next).toEqual({ pr: 4, ids: ['a'], conversation: [] });
  });

  it("doesn't count the person's own comments, or an agent's posted as them, but remembers them", () => {
    const seen = { pr: 4, ids: ['a'] };
    const mine = (t: PrReviewThread) => ({
      ...t,
      comments: t.comments.map((c) => ({ ...c, byViewer: true })),
    });
    const replied = thread('T1', ['a', 'mine']);
    replied.comments[1]!.byViewer = true;
    const own = mine(thread('T2', ['own']));
    const theirs = thread('T3', ['b']);
    const r = newReviewComments(seen, review(4, [replied, own, theirs]));
    expect(r.threads).toEqual([theirs]);
    expect(r.count).toBe(1);
    expect(r.next.ids).toEqual(['a', 'mine', 'own', 'b']);
  });

  it("counts an app's line comments in a thread, not its conversation comments", () => {
    const bot = thread('T1', ['b']);
    bot.comments[0]!.byBot = true;
    const r = newReviewComments(
      { pr: 4, ids: [], conversation: [] },
      review(4, [bot], [{ ...said('ci'), byBot: true }]),
    );
    expect(r.threads).toEqual([bot]);
    expect(r.comments).toEqual([]);
    expect(r.count).toBe(1);
    expect(r.next).toEqual({ pr: 4, ids: ['b'], conversation: ['ci'] });
  });

  it("reports another person's new conversation comments and review summaries", () => {
    const seen = { pr: 4, ids: [], conversation: ['old'] };
    const summary = said('summary');
    const r = newReviewComments(
      seen,
      review(4, [], [said('old'), summary, { ...said('mine'), byViewer: true }]),
    );
    expect(r.comments).toEqual([summary]);
    expect(r.threads).toEqual([]);
    expect(r.count).toBe(1);
    expect(r.next.conversation).toEqual(['old', 'summary', 'mine']);
  });

  it('counts threads and conversation together', () => {
    const r = newReviewComments(
      { pr: 4, ids: [], conversation: [] },
      review(4, [thread('T1', ['a', 'b'])], [said('s')]),
    );
    expect(r.count).toBe(3);
  });

  it('only records the conversation the first time it looks at one, threads still told', () => {
    const t = thread('T1', ['a', 'b']);
    const r = newReviewComments({ pr: 4, ids: ['a'] }, review(4, [t], [said('old')]));
    expect(r.comments).toEqual([]);
    expect(r.threads).toEqual([t]);
    expect(r.count).toBe(1);
    expect(r.next.conversation).toEqual(['old']);
  });

  it('keeps ids of threads resolved since, so reopening one does not re-announce it', () => {
    const r = newReviewComments({ pr: 4, ids: ['a', 'gone'] }, review(4, [thread('T1', ['a'])]));
    expect(r.next.ids).toEqual(['a', 'gone']);
  });
});

describe('unresolvedThreads', () => {
  it('leaves out resolved threads, so they never reach a prompt or the toast', () => {
    const open = thread('T1', ['a']);
    const done = thread('T2', ['b'], { resolved: true });
    expect(unresolvedThreads(review(4, [open, done]))).toEqual([open]);
    const seen = newReviewComments(undefined, review(4, [open])).next;
    expect(
      newReviewComments(
        seen,
        review(4, [
          open,
          { ...done, comments: [...done.comments, ...thread('x', ['c']).comments] },
        ]),
      ).count,
    ).toBe(0);
  });
});
