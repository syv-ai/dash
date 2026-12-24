import { describe, expect, it } from 'vitest';
import type { IssuePage, IssueSummary } from '@shared/issues';
import type { LinkedItem, Project } from '@shared/types';
import type { ResourceState, SearchState } from '@renderer/platform';
import {
  ISSUE_WORDS,
  issueGroups,
  issueListing,
  listedCount,
  readRow,
  selectIssueKind,
  shownListing,
} from '../issueRows';
import type { IssuesListed } from '../issueStore';

const project = (over: Partial<Project>) =>
  ({ id: 'p1', isGitRepo: true, gitRemote: null, ...over }) as Project;
const kindOf = (over: Partial<Project>) => selectIssueKind({ projects: [project(over)] }, 'p1');

describe('selectIssueKind', () => {
  it('names what the forge calls them: issues on GitHub, work items on Azure DevOps', () => {
    expect(kindOf({ gitRemote: 'git@github.com:acme/app.git' })).toBe('issues');
    expect(kindOf({ gitRemote: 'https://dev.azure.com/acme/App/_git/app' })).toBe('workItems');
  });

  it('has none off those forges, without git, or for a project it does not know', () => {
    expect(kindOf({ gitRemote: 'https://gitlab.com/acme/app.git' })).toBeNull();
    expect(kindOf({ gitRemote: null })).toBeNull();
    expect(kindOf({ gitRemote: 'git@github.com:acme/app.git', isGitRepo: false })).toBeNull();
    expect(selectIssueKind({ projects: [] }, 'p1')).toBeNull();
  });
});

const listed = (id: number, over: Partial<IssueSummary> = {}): IssueSummary => ({
  provider: 'github',
  id,
  title: `Issue ${id}`,
  url: `https://github.com/acme/app/issues/${id}`,
  state: 'Open',
  phase: 'active',
  stateColor: null,
  labels: [],
  author: null,
  assignees: [],
  createdAt: '2026-12-01T10:00:00Z',
  pullRequests: [],
  ...over,
});
const linkedIssue = (id: number): LinkedItem => ({
  provider: 'github',
  id,
  title: `Linked ${id}`,
  url: `https://github.com/acme/app/issues/${id}`,
  labels: ['bug'],
});

describe('issueGroups', () => {
  it("leads with the task's linked items, then the listed ones not linked", () => {
    const groups = issueGroups('issues', [linkedIssue(9)], [listed(3), listed(5)], true);
    expect(groups.linked.map((r) => [r.id, r.linked])).toEqual([[9, true]]);
    expect(groups.listed.map((r) => [r.id, r.linked])).toEqual([
      [3, false],
      [5, false],
    ]);
  });

  it('shows a linked item as the forge listed it, once only', () => {
    const fresh = listed(5, { title: 'Renamed', assignees: [{ name: 'ana', url: null }] });
    const groups = issueGroups('issues', [linkedIssue(5)], [listed(3), fresh], true);
    expect(groups.linked).toEqual([{ ...fresh, linked: true, unlisted: false }]);
    expect(groups.listed.map((r) => r.id)).toEqual([3]);
  });

  it('leaves the group out past the first page and in a search, marking a linked item in its place', () => {
    const page = [listed(3), listed(5), listed(7)];
    const groups = issueGroups('issues', [linkedIssue(9), linkedIssue(5)], page, false);
    expect(groups.linked).toEqual([]);
    expect(groups.listed.map((r) => [r.id, r.linked])).toEqual([
      [3, false],
      [5, true],
      [7, false],
    ]);
  });

  it("shows an unlisted GitHub link with no state, as a link doesn't keep one", () => {
    const [row] = issueGroups('issues', [linkedIssue(9)], [], true).linked;
    expect(row).toMatchObject({
      title: 'Linked 9',
      state: null,
      phase: null,
      labels: [{ name: 'bug', color: null }],
    });
  });

  it("reads an unlisted work item's type and tags from its link, and no state: the link's is as old as it", () => {
    const item: LinkedItem = {
      provider: 'ado',
      id: 11,
      title: 'Sign-in',
      url: 'https://dev.azure.com/acme/App/_workitems/edit/11',
      type: 'Bug',
      state: 'Done',
      tags: ['auth'],
    };
    const [row] = issueGroups('workItems', [item], [], true).linked;
    expect(row).toMatchObject({
      state: null,
      phase: null,
      kind: 'Bug',
      labels: [{ name: 'auth', color: null }],
    });
  });

  it('counts a work item linked without its text as not linked yet, so it offers Link again', () => {
    const item: LinkedItem = {
      provider: 'ado',
      id: 11,
      title: 'Sign-in',
      url: 'u',
      type: 'Bug',
      state: 'New',
      textUnread: true,
    };
    const fresh = { ...listed(11), provider: 'ado' as const };
    expect(issueGroups('workItems', [item], [], true).linked).toMatchObject([
      { id: 11, linked: false },
    ]);
    expect(issueGroups('workItems', [item], [fresh], true)).toMatchObject({
      linked: [{ id: 11, linked: false }],
      listed: [],
    });
  });

  it("leaves out a link of another forge: its id names another item on the project's", () => {
    const ado: LinkedItem = { ...linkedIssue(3), provider: 'ado', type: 'Bug', state: 'New' };
    expect(issueGroups('issues', [ado], [listed(3)], true)).toMatchObject({
      linked: [],
      listed: [{ id: 3, linked: false }],
    });
  });
});

describe('a linked item the listing lacks', () => {
  const rowWith = (page: IssueSummary[] | null) =>
    issueGroups('issues', [linkedIssue(9)], page, true).linked[0]!;

  it('is read by its card once the page is in without it, not while it loads', () => {
    expect(rowWith(null).unlisted).toBe(false);
    expect(rowWith([listed(3)]).unlisted).toBe(true);
  });

  it('shows what its card read, keeping what the task says of the link', () => {
    const row = rowWith([]);
    const read = listed(9, { state: 'Closed', phase: 'completed' });
    expect(readRow(row, undefined)).toBe(row);
    expect(readRow(row, read)).toMatchObject({ state: 'Closed', phase: 'completed', linked: true });
  });

  it('leaves a listed row as listed, whatever text its card read since', () => {
    const [row] = issueGroups('issues', null, [listed(3)], true).listed;
    expect(readRow(row!, listed(3, { state: 'Closed' }))).toBe(row);
  });
});

/** A listing's one page. */
const page = (...issues: IssueSummary[]): IssuePage => ({
  issues,
  total: issues.length,
  capped: false,
});

describe('issueListing', () => {
  const offline = { error: new Error('offline') };

  it('is loading until the first answer, and failed when that ask failed', () => {
    expect(issueListing(undefined, null)).toEqual({ kind: 'loading' });
    expect(issueListing(undefined, offline)).toEqual({ kind: 'failed', error: 'offline' });
  });

  it('offers the fix in place of the items when the forge needs the person', () => {
    expect(issueListing({ unreachable: 'gh-signed-out' }, null)).toEqual({
      kind: 'connect',
      unreachable: 'gh-signed-out',
    });
  });

  it('keeps the items listed before beside a failed ask', () => {
    expect(issueListing(page(listed(3)), offline)).toEqual({
      kind: 'listed',
      page: page(listed(3)),
      error: 'offline',
    });
    expect(issueListing(page(), null)).toEqual({ kind: 'listed', page: page(), error: null });
  });
});

describe('shownListing', () => {
  const open: ResourceState<IssuesListed> = {
    data: page(listed(1)),
    status: 'ready',
    error: undefined,
    stale: false,
  };
  const search = (over: Partial<SearchState<IssuesListed>>): SearchState<IssuesListed> => ({
    data: undefined,
    placeholder: false,
    busy: false,
    error: undefined,
    ...over,
  });

  it('lists the open items while no search is asked', () => {
    expect(shownListing(false, open, search({}))).toEqual({
      kind: 'listed',
      page: page(listed(1)),
      error: null,
    });
  });

  it("reads a search answering an earlier query as loading, never as the typed one's matches", () => {
    const earlier = search({ data: page(listed(2)), placeholder: true, busy: true });
    expect(shownListing(true, open, earlier)).toEqual({ kind: 'loading' });
  });

  it("lists a search's own matches", () => {
    const answered = search({ data: page(listed(2)) });
    expect(shownListing(true, open, answered)).toMatchObject({ page: page(listed(2)) });
  });
});

describe('listedCount', () => {
  const { issues, workItems } = ISSUE_WORDS;
  const count = (total: number, capped = false) => ({ total, capped });

  it("counts the items of the state listed in the forge's noun, or a search's matches", () => {
    expect(listedCount(workItems, count(1), 'open')).toBe('1 open work item');
    expect(listedCount(workItems, count(54), 'open')).toBe('54 open work items');
    expect(listedCount(workItems, count(1), 'closed')).toBe('1 closed work item');
    expect(listedCount(issues, count(66), 'all')).toBe('66 issues');
    expect(listedCount(issues, count(1), null)).toBe('1 issue');
  });

  it("says there are more than the forge's pages reach", () => {
    expect(listedCount(issues, count(1000, true), 'open')).toBe('1,000+ open issues');
  });
});
