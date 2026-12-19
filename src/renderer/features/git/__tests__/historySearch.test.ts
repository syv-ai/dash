import { describe, expect, it } from 'vitest';
import type { CommitSummary } from '@renderer/features/editor';
import type { CommitSearchHit } from '@shared/search';
import { historySearchRows, matchReason } from '../historySearch';

const commit = (hash: string, authorDate: number, more: Partial<CommitSummary> = {}) => ({
  hash,
  shortHash: hash.slice(0, 7),
  subject: 'A change',
  body: '',
  authorName: 'Ada',
  authorDate,
  additions: 0,
  deletions: 0,
  ...more,
});

const NONE = [] as const;
const answer = (commits: CommitSearchHit[], placeholder = false) => ({
  data: { commits, truncated: false, stopped: false },
  placeholder,
});

describe('historySearchRows', () => {
  const loaded = [
    commit('c3aaaaa', 3, { subject: 'Fix the parser' }),
    commit('c2bbbbb', 2, { body: 'The parser again' }),
    commit('c1ccccc', 1, { authorName: 'Grace' }),
  ];

  it('filters the loaded commits at once by message, author and sha', () => {
    const rows = (q: string) =>
      historySearchRows({ query: q, commits: loaded, pr: null, found: NONE }).commits.map((c) => [
        c.hash,
        c.matched,
      ]);
    expect(rows('PARSER')).toEqual([
      ['c3aaaaa', ['message']],
      ['c2bbbbb', ['message']],
    ]);
    expect(rows('grace')).toEqual([['c1ccccc', ['author']]]);
    expect(rows('c2bb')).toEqual([['c2bbbbb', ['sha']]]);
  });

  it('joins what main found, once each, every match kept, newest first', () => {
    const older = {
      ...commit('c0ddddd', 0, { subject: 'Old parser work' }),
      matched: ['message' as const],
    };
    const again = { ...loaded[0]!, matched: ['changes' as const] };
    const rows = historySearchRows({
      query: 'parser',
      commits: loaded,
      pr: null,
      found: [answer([again]), answer([older])],
    }).commits;
    expect(rows.map((c) => [c.hash, c.matched])).toEqual([
      ['c3aaaaa', ['message', 'changes']],
      ['c2bbbbb', ['message']],
      ['c0ddddd', ['message']],
    ]);
  });

  it('keeps of an earlier query’s answer only what matches the typed one, as far as it can tell', () => {
    // Main answered "pars"; "parser" is typed now.
    const stale = [
      { ...commit('c9eeeee', 9, { subject: 'Parse more' }), matched: ['message' as const] },
      { ...commit('c8fffff', 8, { subject: 'Parser speedup' }), matched: ['message' as const] },
      { ...commit('c7ggggg', 7), matched: ['changes' as const] },
    ];
    const rows = historySearchRows({
      query: 'parser',
      commits: [],
      pr: null,
      found: [answer(stale, true)],
    }).commits;
    expect(rows.map((c) => [c.hash, c.matched])).toEqual([['c8fffff', ['message']]]);
  });

  it('keeps the PR row when its title or number matches', () => {
    const pr = { number: 42, title: 'Parser rewrite' };
    expect(historySearchRows({ query: 'rewrite', commits: [], pr, found: NONE }).pr).toBe(true);
    expect(historySearchRows({ query: '#42', commits: [], pr, found: NONE }).pr).toBe(true);
    expect(historySearchRows({ query: 'nope', commits: [], pr, found: NONE }).pr).toBe(false);
  });
});

describe('matchReason', () => {
  it('says why a commit is listed only where its subject doesn’t', () => {
    const c = (subject: string, matched: ('message' | 'author' | 'sha' | 'changes')[]) => ({
      ...commit('abc1234', 1, { subject }),
      matched,
    });
    expect(matchReason(c('Fix the parser', ['message']), 'parser')).toBeNull();
    expect(matchReason(c('Tidy', ['message']), 'parser')).toBe('in message');
    expect(matchReason(c('Tidy', ['author']), 'ada')).toBe('author');
    expect(matchReason(c('Tidy', ['changes']), 'parser')).toBe('in changes');
    expect(matchReason(c('Tidy', ['sha']), 'abc1')).toBeNull();
  });
});
