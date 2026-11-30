import { describe, it, expect } from 'vitest';
import type { PrReviewComment, PrReviewThread } from '@shared/types';
import { MENTION, mentionAt, mentionCandidates } from '../mentions';

const comment = (author: string): PrReviewComment => ({
  id: author,
  author,
  authorUrl: null,
  body: '',
  createdAt: '',
  url: '',
  reactions: [],
});
const thread = (...authors: string[]): PrReviewThread => ({
  id: authors.join(),
  path: 'a.ts',
  line: 1,
  startLine: null,
  side: 'RIGHT',
  isOutdated: false,
  resolved: false,
  comments: authors.map(comment),
});

describe('mentionCandidates', () => {
  it('lists the author, reviewers, assignees, then commenters, each once', () => {
    expect(
      mentionCandidates({
        author: 'bo',
        reviewers: [{ name: 'ann', url: null, state: 'approved' }],
        assignees: ['cy', 'bo'],
        threads: [thread('di', 'bo'), thread('ghost')],
        conversation: [comment('ed'), comment('ann')],
      }),
    ).toEqual(['bo', 'ann', 'cy', 'di', 'ed']);
  });

  it('leaves out placeholder authors', () => {
    expect(
      mentionCandidates({
        author: 'Unknown',
        reviewers: [],
        assignees: [],
        threads: [thread('ghost', 'Ann Reviewer')],
        conversation: [],
      }),
    ).toEqual(['Ann Reviewer']);
  });
});

describe('mentionAt', () => {
  it('finds the @ the caret is typing after', () => {
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('hi @an', 6)).toEqual({ start: 3, query: 'an' });
    expect(mentionAt('(@bo-x.y', 8)).toEqual({ start: 1, query: 'bo-x.y' });
  });

  it('reads only up to the caret', () => {
    expect(mentionAt('hi @annie there', 6)).toEqual({ start: 3, query: 'an' });
  });

  it('is not one inside a word, or after a space', () => {
    expect(mentionAt('me@host', 7)).toBeNull();
    expect(mentionAt('@ann ', 5)).toBeNull();
    expect(mentionAt('no at', 5)).toBeNull();
  });
});

describe('MENTION', () => {
  it('lists the people matching the query, prefix matches first', () => {
    expect(MENTION.filter(['bo', 'annie', 'joanna', 'Ann Reviewer'], 'an')).toEqual([
      'annie',
      'Ann Reviewer',
      'joanna',
    ]);
  });

  it('replaces the whole name the caret is in with @name and a space', () => {
    const at = mentionAt('hi @nicolai', 7)!;
    expect(MENTION.insert('hi @nicolai', at, 7, 'nicolai')).toEqual({
      text: 'hi @nicolai ',
      caret: 12,
    });
  });
});
