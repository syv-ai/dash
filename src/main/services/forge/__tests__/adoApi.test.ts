import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adoIssueSummary,
  getAdoPullRequestChecks,
  getAdoWorkItem,
  getAdoWorkItemDetail,
  hasAdoCredential,
  postAdoBranchComment,
  searchAdoWorkItems,
  testAdoConnection,
} from '../adoApi';

const config = {
  organizationUrl: 'https://dev.azure.com/org/',
  project: 'My Proj',
  auth: { kind: 'pat' as const, pat: 'p' },
};
const PROJECT = 'https://dev.azure.com/org/My%20Proj';

/** One request the fake Azure DevOps saw: its method, URL past the project and body. */
interface Seen {
  method: string;
  path: string;
  body: unknown;
  contentType: string | null;
}

let seen: Seen[];

/** Answers each request with the first route its path (past the organization) starts with; 404 otherwise. */
function serve(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      const path = url
        .replace('https://dev.azure.com/org/', '')
        .replace(/[?&]api-version=[^&]*$/, '');
      seen.push({
        method: init.method ?? 'GET',
        path,
        body: init.body ? JSON.parse(init.body as string) : undefined,
        contentType: headers['Content-Type'] ?? null,
      });
      const key = Object.keys(routes).find((k) => path.startsWith(k));
      if (key === undefined) return new Response('', { status: 404 });
      return new Response(JSON.stringify(routes[key]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

const workItem = (id: number, title: string, parent?: number) => ({
  id,
  fields: {
    'System.TeamProject': 'My Proj',
    'System.Title': title,
    'System.State': 'Active',
    'System.WorkItemType': 'Task',
    'System.AssignedTo': { displayName: 'Ada' },
    'System.Tags': 'a; b',
  },
  _links: { html: { href: `https://ado/wi/${id}` } },
  relations: parent
    ? [
        {
          rel: 'System.LinkTypes.Hierarchy-Reverse',
          url: `https://ado/_apis/wit/workItems/${parent}`,
        },
      ]
    : [],
});

beforeEach(() => {
  seen = [];
});
afterEach(() => vi.unstubAllGlobals());

describe('Azure DevOps work items', () => {
  it('tries a number as an id first, with its parents up the chain', async () => {
    serve({
      'My%20Proj/_apis/wit/workitems?ids=12&': { value: [workItem(12, 'Fix', 5)] },
      'My%20Proj/_apis/wit/workitems?ids=5&': { value: [workItem(5, 'Story', 1)] },
      'My%20Proj/_apis/wit/workitems?ids=1&': { value: [workItem(1, 'Epic')] },
    });
    const [item] = await searchAdoWorkItems(config, '#12');
    expect(item).toMatchObject({
      id: 12,
      title: 'Fix',
      state: 'Active',
      type: 'Task',
      url: 'https://ado/wi/12',
      assignedTo: 'Ada',
      tags: ['a', 'b'],
    });
    expect(item!.parents!.map((p) => p.title)).toEqual(['Story', 'Epic']);
    expect(seen[0]!.path).toBe('My%20Proj/_apis/wit/workitems?ids=12&$expand=relations');
  });

  it("falls back to a title search in the project when the id doesn't exist", async () => {
    serve({
      'My%20Proj/_apis/wit/wiql': { workItems: [{ id: 3 }] },
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [workItem(3, 'Found')] },
    });
    expect((await searchAdoWorkItems(config, '42')).map((i) => i.id)).toEqual([3]);
    expect(seen.find((s) => s.method === 'POST')!.body).toEqual({
      query:
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Title] CONTAINS '42' ORDER BY [System.ChangedDate] DESC",
    });
  });

  it("searches by title when the id is another project's, ids being the organization's", async () => {
    const elsewhere = workItem(42, 'Elsewhere');
    elsewhere.fields['System.TeamProject'] = 'Other';
    serve({
      'My%20Proj/_apis/wit/workitems?ids=42&': { value: [elsewhere] },
      'My%20Proj/_apis/wit/wiql': { workItems: [{ id: 3 }] },
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [workItem(3, 'Found')] },
    });
    expect((await searchAdoWorkItems(config, '#42')).map((i) => i.id)).toEqual([3]);
  });

  it('searches a title as typed, non-ASCII letters too, with a quote escaped', async () => {
    serve({ 'My%20Proj/_apis/wit/wiql': { workItems: [] } });
    await searchAdoWorkItems(config, "Kør Åses <rapport> it's");
    expect(seen[0]!.body).toEqual({
      query:
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Title] CONTAINS 'Kør Åses <rapport> it''s' ORDER BY [System.ChangedDate] DESC",
    });
  });

  it("lists the project's open items for an empty query, Done ones left out", async () => {
    serve({ 'My%20Proj/_apis/wit/wiql': { workItems: [] } });
    expect(await searchAdoWorkItems(config, ' ')).toEqual([]);
    expect(seen[0]!.body).toEqual({
      query:
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Removed', 'Done') ORDER BY [System.ChangedDate] DESC",
    });
  });

  it('reads one work item, and refuses one that is missing', async () => {
    serve({
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [workItem(3, 'One')] },
      'My%20Proj/_apis/wit/workitems?ids=4&': { value: [] },
    });
    expect((await getAdoWorkItem(config, 3)).title).toBe('One');
    await expect(getAdoWorkItem(config, 4)).rejects.toThrow('Work item 4 not found');
  });

  it('lists a work item as open unless its state ends it', () => {
    const wi = { id: 3, title: 'T', state: 'Active', type: 'Bug', url: 'u', assignedTo: 'Ada' };
    expect(adoIssueSummary({ ...wi, tags: ['x'] })).toEqual({
      provider: 'ado',
      id: 3,
      title: 'T',
      url: 'u',
      open: true,
      state: 'Active',
      kind: 'Bug',
      labels: ['x'],
      assignees: ['Ada'],
    });
    for (const state of ['Closed', 'Removed', 'Done']) {
      expect(adoIssueSummary({ ...wi, state }).open).toBe(false);
    }
  });

  it('reads a work item with its text in Markdown and its newest comments, oldest first', async () => {
    const item = workItem(3, 'One');
    Object.assign(item.fields, {
      'System.Description': '<div>Why</div><div><br></div><div>It &amp; it</div>',
      'Microsoft.VSTS.Common.AcceptanceCriteria': '<ul><li>works</li></ul>',
      'Microsoft.VSTS.TCM.ReproSteps': '',
    });
    serve({
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [item] },
      'My%20Proj/_apis/wit/workItems/3/comments': {
        totalCount: 53,
        count: 3,
        comments: [
          {
            id: 30,
            text: '<p>newest</p>',
            createdBy: { displayName: 'Bo' },
            createdDate: '2026-12-03',
          },
          {
            text: 'gone',
            createdBy: { displayName: 'Cy' },
            createdDate: '2026-12-02',
            isDeleted: true,
          },
          {
            id: 10,
            text: '<b>older</b>',
            createdBy: { displayName: 'Ada' },
            createdDate: '2026-12-01',
          },
        ],
      },
    });
    const detail = await getAdoWorkItemDetail(config, 3);
    expect(detail).toMatchObject({
      provider: 'ado',
      id: 3,
      kind: 'Task',
      body: 'Why\n\nIt & it',
      sections: [{ heading: 'Acceptance criteria', body: '-   works' }],
      comments: [
        { id: '10', author: 'Ada', createdAt: '2026-12-01', body: '**older**' },
        { id: '30', author: 'Bo', createdAt: '2026-12-03', body: 'newest' },
      ],
      earlierComments: 50,
    });
    const comments = vi
      .mocked(fetch)
      .mock.calls.map(([url]) => String(url))
      .find((url) => url.includes('/comments'));
    expect(comments).toBe(
      `${PROJECT}/_apis/wit/workItems/3/comments?$top=50&order=desc&api-version=7.1-preview.4`,
    );
  });

  it('keeps text already in Markdown as written, converting only HTML', async () => {
    const item = {
      ...workItem(5, 'Md'),
      multilineFieldsFormat: { 'System.Description': 'markdown' },
    };
    Object.assign(item.fields, {
      'System.Description': '# Why\n\nUse `List<string>` *here*',
      'Microsoft.VSTS.Common.AcceptanceCriteria': '<b>done</b>',
    });
    serve({
      'My%20Proj/_apis/wit/workitems?ids=5&': { value: [item] },
      'My%20Proj/_apis/wit/workItems/5/comments': {
        totalCount: 2,
        comments: [
          { id: 2, text: '**md** <x>', format: 'markdown', createdDate: '2026-12-02' },
          { id: 1, text: '<i>html</i>', format: 'html', createdDate: '2026-12-01' },
        ],
      },
    });
    expect(await getAdoWorkItemDetail(config, 5)).toMatchObject({
      body: '# Why\n\nUse `List<string>` *here*',
      sections: [{ heading: 'Acceptance criteria', body: '**done**' }],
      comments: [
        { id: '1', body: '_html_' },
        { id: '2', body: '**md** <x>' },
      ],
    });
  });

  it('reads the item without comments when only its comments fail', async () => {
    serve({ 'My%20Proj/_apis/wit/workitems?ids=6&': { value: [workItem(6, 'Quiet')] } });
    expect(await getAdoWorkItemDetail(config, 6)).toMatchObject({
      id: 6,
      title: 'Quiet',
      comments: [],
      earlierComments: 0,
    });
  });

  it("gives a Bug's repro steps as a section", async () => {
    const item = workItem(4, 'Crash');
    Object.assign(item.fields, { 'Microsoft.VSTS.TCM.ReproSteps': '<div>Click it</div>' });
    serve({
      'My%20Proj/_apis/wit/workitems?ids=4&': { value: [item] },
      'My%20Proj/_apis/wit/workItems/4/comments': { totalCount: 0, comments: [] },
    });
    expect(await getAdoWorkItemDetail(config, 4)).toMatchObject({
      body: '',
      sections: [{ heading: 'Repro steps', body: 'Click it' }],
      comments: [],
      earlierComments: 0,
    });
  });

  it("comments the branch in the item's history as a JSON patch", async () => {
    serve({ 'My%20Proj/_apis/wit/workitems/9': {} });
    await postAdoBranchComment(config, 9, 'feat/x');
    await postAdoBranchComment(config, 9, 'feat/x', false);
    expect(seen.map((s) => [s.method, s.path, s.contentType, s.body])).toEqual([
      [
        'PATCH',
        'My%20Proj/_apis/wit/workitems/9',
        'application/json-patch+json',
        [
          {
            op: 'add',
            path: '/fields/System.History',
            value: 'A task branch has been created for this work item:\n\n<code>feat/x</code>',
          },
        ],
      ],
      [
        'PATCH',
        'My%20Proj/_apis/wit/workitems/9',
        'application/json-patch+json',
        [
          {
            op: 'add',
            path: '/fields/System.History',
            value:
              'A task is working on this work item on an existing branch:\n\n<code>feat/x</code>',
          },
        ],
      ],
    ]);
  });
});

describe('Azure DevOps connection', () => {
  it("tests a connection against the project's queries", async () => {
    serve({ 'My%20Proj/_apis/wit/queries': {} });
    await testAdoConnection(config);
    expect(seen.map((s) => s.path)).toEqual(['My%20Proj/_apis/wit/queries']);
    serve({});
    await expect(testAdoConnection(config)).rejects.toThrow();
  });

  it('has a credential whenever a PAT is saved, asking no one', async () => {
    serve({});
    expect(await hasAdoCredential(config)).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe('getAdoPullRequestChecks', () => {
  it("reads the PR's policy evaluations and statuses, leaving out what can't be read", async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': {
        value: [
          {
            configuration: {
              type: { id: 'cbdc66da-9728-4af8-aada-9a5a32e4a226', displayName: 'Status' },
            },
            status: 'rejected',
            context: { buildId: 77 },
          },
        ],
      },
    });
    const checks = await getAdoPullRequestChecks(config, 'my repo', 8, 'P1');
    expect(seen.map((s) => s.path)).toEqual([
      `My%20Proj/_apis/policy/evaluations?artifactId=${encodeURIComponent('vstfs:///CodeReview/CodeReviewId/P1/8')}`,
      'My%20Proj/_apis/git/repositories/my%20repo/pullRequests/8/statuses',
    ]);
    expect(checks).not.toEqual([]);
    expect(JSON.stringify(checks)).toContain(`${PROJECT}/_build/results?buildId=77`);
  });

  it('asks for no evaluations without the project id', async () => {
    serve({ 'My%20Proj/_apis/git/repositories': { value: [] } });
    await getAdoPullRequestChecks(config, 'r', 8, undefined);
    expect(seen.map((s) => s.path)).toEqual([
      'My%20Proj/_apis/git/repositories/r/pullRequests/8/statuses',
    ]);
  });
});
