import { describe, expect, it } from 'vitest';
import type { PrReviewThread } from '@shared/pr';
import { threadMarks } from '../threadMarks';

const thread = (id: string, over: Partial<PrReviewThread> = {}): PrReviewThread => ({
  id,
  path: 'a.ts',
  line: 3,
  startLine: null,
  side: 'RIGHT',
  isOutdated: false,
  resolved: false,
  comments: [
    {
      id: `${id}-c`,
      author: 'ana',
      body: 'Rename this\nplease',
      createdAt: '',
      url: '',
      authorUrl: null,
      reactions: [],
      byViewer: false,
      byBot: false,
    },
  ],
  ...over,
});

describe('threadMarks', () => {
  it('marks a thread on its line, by its author and first line', () => {
    expect(threadMarks([thread('t')])).toEqual([
      {
        id: 't',
        kind: 'thread',
        line: 3,
        startLine: 3,
        endLine: 3,
        who: '@ana',
        text: 'Rename this',
      },
    ]);
  });

  it('spans a multi-line thread from its start line, and reveals its last', () => {
    expect(threadMarks([thread('t', { startLine: 10, line: 19 })])).toMatchObject([
      { line: 19, startLine: 10, endLine: 19 },
    ]);
  });

  it('kinds resolved threads apart, and skips threads off the code', () => {
    const marks = threadMarks([
      thread('open'),
      thread('done', { resolved: true }),
      thread('off', { line: null }),
    ]);
    expect(marks.map((m) => [m.id, m.kind])).toEqual([
      ['open', 'thread'],
      ['done', 'resolved'],
    ]);
  });

  it('names a thread with no comments a ghost’s', () => {
    expect(threadMarks([thread('t', { comments: [] })])).toMatchObject([
      { who: '@ghost', text: '' },
    ]);
  });
});
