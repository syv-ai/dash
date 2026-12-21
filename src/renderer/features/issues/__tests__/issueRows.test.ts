import { describe, expect, it } from 'vitest';
import type { IssueSummary } from '@shared/issues';
import type { LinkedItem, Project } from '@shared/types';
import { issueGroups, issueListing, selectIssueKind } from '../issueRows';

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
  open: true,
  state: 'Open',
  labels: [],
  assignees: [],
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
  it("puts the task's linked items first, then the listed ones not linked", () => {
    const groups = issueGroups('issues', [linkedIssue(9)], [listed(3), listed(5)]);
    expect(groups.linked.map((r) => [r.id, r.linked])).toEqual([[9, true]]);
    expect(groups.listed.map((r) => [r.id, r.linked])).toEqual([
      [3, false],
      [5, false],
    ]);
  });

  it('shows a linked item as the forge listed it, once only', () => {
    const fresh = listed(5, { title: 'Renamed', assignees: ['ana'] });
    const groups = issueGroups('issues', [linkedIssue(5)], [listed(3), fresh]);
    expect(groups.linked).toEqual([{ ...fresh, linked: true }]);
    expect(groups.listed.map((r) => r.id)).toEqual([3]);
  });

  it("shows an unlisted GitHub link with no state, as a link doesn't keep one", () => {
    const [row] = issueGroups('issues', [linkedIssue(9)], []).linked;
    expect(row).toMatchObject({ title: 'Linked 9', open: null, state: null, labels: ['bug'] });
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
    const [row] = issueGroups('workItems', [item], []).linked;
    expect(row).toMatchObject({ open: null, state: null, kind: 'Bug', labels: ['auth'] });
  });

  it("leaves out a link of another forge: its id names another item on the project's", () => {
    const ado: LinkedItem = { ...linkedIssue(3), provider: 'ado', type: 'Bug', state: 'New' };
    expect(issueGroups('issues', [ado], [listed(3)])).toMatchObject({
      linked: [],
      listed: [{ id: 3, linked: false }],
    });
  });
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
    expect(issueListing([listed(3)], offline)).toEqual({
      kind: 'listed',
      issues: [listed(3)],
      error: 'offline',
    });
    expect(issueListing([], null)).toEqual({ kind: 'listed', issues: [], error: null });
  });
});
