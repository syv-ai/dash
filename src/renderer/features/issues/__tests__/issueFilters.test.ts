import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ISSUE_FILTER, type IssueFilter } from '@shared/issues';
import { storage } from '@renderer/platform';
import {
  clearIssueFilter,
  issueFilterOf,
  loadIssueFilters,
  personChoice,
  personOf,
  setIssueFilter,
  useIssueFilters,
} from '../issueFilters';

const NAME = 'dash:issue-filters';
const filterOf = (projectId: string) => issueFilterOf(useIssueFilters.getState(), projectId);
/** Dash started again, on what was stored. */
const restart = () => {
  useIssueFilters.setState({ byProject: {} });
  loadIssueFilters();
};

beforeEach(() => {
  storage.byName.removeItem(NAME);
  useIssueFilters.setState({ byProject: {} });
});

describe("a project's filter", () => {
  it('is kept across runs, for that project alone', () => {
    setIssueFilter('p1', { state: 'closed', labels: ['good "first" issue'] });
    setIssueFilter('p1', { assignee: 'me', author: { name: 'ana' }, kind: 'Bug' });
    restart();
    expect(filterOf('p1')).toEqual({
      state: 'closed',
      assignee: 'me',
      author: { name: 'ana' },
      labels: ['good "first" issue'],
      kind: 'Bug',
    } satisfies IssueFilter);
    expect(filterOf('p2')).toEqual(DEFAULT_ISSUE_FILTER);
  });

  it('is forgotten once cleared', () => {
    setIssueFilter('p1', { state: 'all' });
    clearIssueFilter('p1');
    restart();
    expect(filterOf('p1')).toEqual(DEFAULT_ISSUE_FILTER);
    expect(storage.byName.getItem(NAME)).toBe('{}');
  });

  it('takes the default for any part that does not read back', () => {
    const saved = { state: 'reopened', assignee: { name: '' }, author: 'me', labels: ['bug', 3] };
    storage.byName.setItem(NAME, JSON.stringify({ p1: saved, p2: null }));
    restart();
    expect(filterOf('p1')).toEqual({ ...DEFAULT_ISSUE_FILTER, author: 'me', labels: ['bug'] });
    expect(filterOf('p2')).toEqual(DEFAULT_ISSUE_FILTER);
  });

  it('is the default where what is stored is no JSON', () => {
    storage.byName.setItem(NAME, '{');
    restart();
    expect(filterOf('p1')).toEqual(DEFAULT_ISSUE_FILTER);
  });
});

it('tells a person called "me" from oneself', () => {
  for (const person of ['me', 'none', 'anyone', { name: 'me' }] as const) {
    expect(personOf(personChoice(person).value)).toEqual(person);
  }
});
