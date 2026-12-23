import { describe, expect, it } from 'vitest';
import type { CommitSummary } from '@renderer/features/editor';
import type { CommitSearchHit } from '@shared/search';
import {
  describeHistorySearch,
  historySearch,
  historySearchNote,
  matchReason,
} from '../historySearch';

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

const NONE = { data: undefined, placeholder: false, busy: false, error: undefined };
const answer = (commits: CommitSearchHit[], placeholder = false) => ({
  ...NONE,
  data: { commits, truncated: false, stopped: false },
  placeholder,
});
const failure = (message: string) => ({ ...NONE, error: new Error(message) });

describe('historySearch', () => {
  const loaded = [
    commit('c3aaaaa', 3, { subject: 'Fix the parser' }),
    commit('c2bbbbb', 2, { body: 'The parser again' }),
    commit('c1ccccc', 1, { authorName: 'Grace' }),
  ];

  it('filters the loaded commits at once by message, author and sha', () => {
    const rows = (q: string) =>
      historySearch({ query: q, commits: loaded, pr: null, log: NONE, changes: NONE }).commits.map(
        (c) => [c.hash, c.matched],
      );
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
    const rows = historySearch({
      query: 'parser',
      commits: loaded,
      pr: null,
      log: answer([again]),
      changes: answer([older]),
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
    const rows = historySearch({
      query: 'parser',
      commits: [],
      pr: null,
      log: answer(stale, true),
      changes: NONE,
    }).commits;
    expect(rows.map((c) => [c.hash, c.matched])).toEqual([['c8fffff', ['message']]]);
  });

  it('keeps the PR row when its title or number matches', () => {
    const pr = { number: 42, title: 'Parser rewrite' };
    expect(historySearch({ query: 'rewrite', commits: [], pr, log: NONE, changes: NONE }).pr).toBe(
      true,
    );
    expect(historySearch({ query: '#42', commits: [], pr, log: NONE, changes: NONE }).pr).toBe(
      true,
    );
    expect(historySearch({ query: 'nope', commits: [], pr, log: NONE, changes: NONE }).pr).toBe(
      false,
    );
  });
});

describe('how a history search stands', () => {
  const loaded = [commit('c3aaaaa', 3, { subject: 'Fix the parser' })];
  const outcome = (
    query: string,
    states: Partial<Pick<Parameters<typeof historySearch>[0], 'log' | 'changes'>>,
  ) =>
    historySearch({ query, commits: loaded, pr: null, log: NONE, changes: NONE, ...states })
      .outcome;

  it('counts what it found, none included, once its searches answered', () => {
    const answered = { log: answer([]), changes: answer([]) };
    expect(describeHistorySearch(outcome('parser', answered))).toBe('1 commit');
    expect(describeHistorySearch(outcome('nowhere', answered))).toBe('0 commits');
  });

  it('says why a search failed and gives no count, whichever of the two it was', () => {
    const message = 'error: Could not read f81c\nfatal: Failed to traverse parents';
    const log = outcome('nowhere', { log: failure(message), changes: answer([]) });
    expect(log).toEqual({ kind: 'failed', failure: { what: 'commits', message } });
    expect(describeHistorySearch(log)).toBeUndefined();
    const changes = outcome('parser', { log: answer([]), changes: failure(message) });
    expect(changes).toEqual({ kind: 'failed', failure: { what: 'changes', message } });
    expect(describeHistorySearch(changes)).toBeUndefined();
  });

  it('says what is still searched rather than a count that may grow', () => {
    const running = { ...NONE, busy: true };
    // Two characters: only the log is searched.
    const log = outcome('no', { log: running });
    expect(log).toEqual({ kind: 'searching', what: 'commits' });
    expect(describeHistorySearch(log)).toBe('Searching…');
    const changes = outcome('parser', { log: answer([]), changes: running });
    expect(describeHistorySearch(changes)).toBe('Searching changes…');
  });

  it('gives no count when the search of changes gave up', () => {
    const gaveUp = { ...NONE, data: { commits: [], truncated: false, stopped: true } };
    const stopped = outcome('parser', { log: answer([]), changes: gaveUp });
    expect(stopped).toEqual({ kind: 'stopped' });
    expect(describeHistorySearch(stopped)).toBeUndefined();
  });
});

describe('historySearchNote', () => {
  const said = (outcome: Parameters<typeof historySearchNote>[0], listed = false) =>
    historySearchNote(outcome, listed);

  it('says nothing matched only once every search has answered and nothing is listed', () => {
    expect(said({ kind: 'listed', count: 0 }).empty).toBe('No commits match');
    expect(said({ kind: 'listed', count: 0 }, true).empty).toBe(false);
    expect(said({ kind: 'searching', what: 'commits' }).empty).toBe(false);
    expect(said({ kind: 'searching', what: 'changes' }).empty).toBe(false);
  });

  it('says a search gave up or failed whatever is listed, never that nothing matched', () => {
    const failure = { what: 'commits', message: 'offline' };
    for (const listed of [true, false]) {
      expect(said({ kind: 'stopped' }, listed)).toEqual({
        failed: null,
        empty: 'Search of changes stopped: too slow',
      });
      expect(said({ kind: 'failed', failure }, listed)).toEqual({ failed: failure, empty: false });
    }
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
