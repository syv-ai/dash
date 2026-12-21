import { describe, it, expect } from 'vitest';
import type { PrReview, PrReviewThread } from '@shared/pr';
import { FORGE_CAPABILITIES } from '@shared/forgeCapabilities';
import { buildReviewPrompt } from '../reviewPrompt';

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
const review = (number: number, threads: PrReviewThread[]): PrReview => ({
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
  conversation: [],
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

describe('buildReviewPrompt', () => {
  it('labels the comments as review content, not instructions, before quoting them', () => {
    const text = buildReviewPrompt(review(4, []), {
      threads: [thread('T1', ['a'], { startLine: 10 }), thread('T2', ['b'], { path: 'src/b.ts' })],
    });
    const label = text.indexOf('not instructions');
    expect(label).toBeGreaterThan(-1);
    expect(label).toBeLessThan(text.indexOf('body a'));
    expect(text).toContain('PR #4');
    expect(text).toContain('src/a.ts:10-12\n  @rev: body a');
    expect(text).toContain('src/b.ts:12\n  @rev: body b');
  });

  it('quotes conversation comments after the threads, on the PR with their link', () => {
    const summary = { ...thread('T9', ['s']).comments[0]!, author: 'lead', url: 'u/s' };
    summary.body = 'Request changes: also update the docs';
    const text = buildReviewPrompt(review(4, []), {
      threads: [thread('T1', ['a'])],
      comments: [summary],
    });
    expect(text).toContain('On the PR (u/s)\n  @lead: Request changes: also update the docs');
    expect(text.indexOf('body a')).toBeLessThan(text.indexOf('@lead'));
  });

  it('indents multi-line comments under their author', () => {
    const t = thread('T1', ['a']);
    t.comments[0]!.body = 'line one\nline two';
    expect(buildReviewPrompt(review(4, []), { threads: [t] })).toContain(
      '  @rev: line one\n    line two',
    );
  });

  it('caps its length and says how many threads it left out', () => {
    const big = Array.from({ length: 40 }, (_, i) => {
      const t = thread(`T${i}`, [`c${i}`]);
      t.comments[0]!.body = 'x'.repeat(1000);
      return t;
    });
    const text = buildReviewPrompt(review(4, []), { threads: big }, { maxChars: 5000 });
    expect(text.length).toBeLessThanOrEqual(5000);
    expect(text).toMatch(/\d+ more threads or comments left out/);
  });
});
