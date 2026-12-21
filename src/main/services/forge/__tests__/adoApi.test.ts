import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adoIssueSummary,
  getAdoPullRequestChecks,
  getAdoWorkItem,
  getAdoWorkItemDetail,
  readAdoPullRequestChecks,
  hasAdoCredential,
  postAdoBranchComment,
  searchAdoWorkItems,
  testAdoConnection,
} from '../adoApi';
import { formatTaskContextPrompt, linkedAdoWorkItem } from '@shared/taskContext';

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

/** A route's answer of an HTTP error, with a JSON body as Azure DevOps sends one. */
class Refused {
  constructor(
    readonly status: number,
    readonly contentType = 'application/json',
  ) {}
}

/** Answers each request with the first route its path (past the organization) starts with,
 *  or what a function route makes of its body; 404 otherwise. */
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
      const route = routes[key];
      if (route instanceof Refused) {
        return new Response('{"message":"refused"}', {
          status: route.status,
          headers: { 'content-type': route.contentType },
        });
      }
      const answer = typeof route === 'function' ? route(seen.at(-1)!.body) : route;
      return new Response(JSON.stringify(answer), {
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
  /** A WIQL route answering an id query in the project with `found`, any other with `others`. */
  const wiqlById =
    (found: number[], others: number[] = []) =>
    (body: unknown) => ({
      workItems: ((body as { query: string }).query.includes('[System.Id] =') ? found : others).map(
        (id) => ({ id }),
      ),
    });

  it('tries a number as an id in the project first', async () => {
    serve({
      'My%20Proj/_apis/wit/wiql': wiqlById([12]),
      'My%20Proj/_apis/wit/workitems?ids=12&': { value: [workItem(12, 'Fix')] },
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
    expect(seen[0]!.body).toEqual({
      query:
        'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = 12 ORDER BY [System.ChangedDate] DESC',
    });
  });

  it('finds an id in a project saved by its GUID, which the route resolves', async () => {
    const guid = '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c';
    serve({
      [`${guid}/_apis/wit/wiql`]: wiqlById([12]),
      [`${guid}/_apis/wit/workitems?ids=12&`]: { value: [workItem(12, 'Fix')] },
    });
    const found = await searchAdoWorkItems({ ...config, project: guid }, '12');
    expect(found.map((i) => i.id)).toEqual([12]);
  });

  it("falls back to a title search in the project when the id isn't the project's", async () => {
    serve({
      'My%20Proj/_apis/wit/wiql': wiqlById([], [3]),
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [workItem(3, 'Found')] },
    });
    expect((await searchAdoWorkItems(config, '#42')).map((i) => i.id)).toEqual([3]);
    expect(seen.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([
      {
        query:
          'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = 42 ORDER BY [System.ChangedDate] DESC',
      },
      {
        query:
          "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Title] CONTAINS '#42' ORDER BY [System.ChangedDate] DESC",
      },
    ]);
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

  it('reads one work item with its parents up the chain, and refuses one that is missing', async () => {
    serve({
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [workItem(3, 'One', 5)] },
      'My%20Proj/_apis/wit/workitems?ids=5&': { value: [workItem(5, 'Story', 1)] },
      'My%20Proj/_apis/wit/workitems?ids=1&': { value: [workItem(1, 'Epic')] },
      'My%20Proj/_apis/wit/workitems?ids=4&': { value: [] },
    });
    const item = await getAdoWorkItem(config, 3);
    expect(item.title).toBe('One');
    expect(item.parents!.map((p) => p.title)).toEqual(['Story', 'Epic']);
    expect(seen[0]!.path).toBe('My%20Proj/_apis/wit/workitems?ids=3&$expand=relations');
    await expect(getAdoWorkItem(config, 4)).rejects.toThrow('Work item 4 not found');
  });

  it("refuses another project's work item, though Azure DevOps answers any of the organization's", async () => {
    const elsewhere = workItem(6, 'Secret');
    elsewhere.fields['System.TeamProject'] = 'Other';
    serve({
      'My%20Proj/_apis/wit/workitems?ids=6&': { value: [elsewhere] },
      'my%20proj/_apis/wit/workitems?ids=8&': { value: [workItem(8, 'Ours')] },
    });
    await expect(getAdoWorkItem(config, 6)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await getAdoWorkItem({ ...config, project: 'my%20proj' }, 8)).title).toBe('Ours');
  });

  it('answers a work item Azure DevOps has not as NOT_FOUND', async () => {
    serve({});
    await expect(getAdoWorkItem(config, 404)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reads a work item for a connection that names its project by GUID', async () => {
    const guid = '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c';
    serve({ [`${guid}/_apis/wit/workitems?ids=9&`]: { value: [workItem(9, 'By id')] } });
    expect((await getAdoWorkItem({ ...config, project: guid }, 9)).title).toBe('By id');
  });

  it("puts a linked work item's text in the task's context as Markdown, never its HTML", async () => {
    const item = workItem(7, 'Rich');
    Object.assign(item.fields, {
      'System.Description': `<div>Steps &amp; <b>notes</b></div>${'<div>More of it.</div>'.repeat(200)}`,
      'Microsoft.VSTS.Common.AcceptanceCriteria':
        '<ul><li><a href="https://x.test/a">spec</a></li></ul>',
    });
    serve({
      'My%20Proj/_apis/wit/wiql': { workItems: [{ id: 7 }] },
      'My%20Proj/_apis/wit/workitems?ids=7&': { value: [item] },
    });
    const context = formatTaskContextPrompt([linkedAdoWorkItem(await getAdoWorkItem(config, 7))])!;
    expect(context).not.toMatch(/<\/?[a-z]/i);
    expect(context).toContain('### Description\nSteps & **notes**\n\nMore of it.');
    const [, description] = /### Description\n([^]*?)\n### Acceptance Criteria\n/.exec(context)!;
    expect(description!.length).toBeLessThanOrEqual(2000);
    expect(description).toMatch(/…$/);
    expect(context).toMatch(/\n### Acceptance Criteria\n- {3}\[spec\]\(https:\/\/x\.test\/a\)$/);
  });

  it('lists work items without their text or parents, so a listing converts no HTML', async () => {
    const item = workItem(7, 'Rich', 5);
    Object.assign(item.fields, { 'System.Description': '<div>Steps</div>' });
    serve({
      'My%20Proj/_apis/wit/wiql': { workItems: [{ id: 7 }] },
      'My%20Proj/_apis/wit/workitems?ids=7&': { value: [item] },
    });
    const [listed] = await searchAdoWorkItems(config, 'Rich');
    expect(listed).toEqual({
      id: 7,
      title: 'Rich',
      state: 'Active',
      type: 'Task',
      url: 'https://ado/wi/7',
      assignedTo: 'Ada',
      tags: ['a', 'b'],
    });
    expect(seen.at(-1)!.path).toBe(
      'My%20Proj/_apis/wit/workitems?ids=7&fields=System.Id,System.Title,System.State,System.WorkItemType,System.AssignedTo,System.Tags',
    );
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

  it('drops the characters from text already in Markdown that it drops from converted HTML', async () => {
    const item = {
      ...workItem(5, 'Md'),
      multilineFieldsFormat: { 'System.Description': 'markdown' },
    };
    Object.assign(item.fields, { 'System.Description': 'a\u202eb\u200bc\u0007d\u2060e' });
    serve({ 'My%20Proj/_apis/wit/workitems?ids=5&': { value: [item] } });
    expect((await getAdoWorkItem(config, 5)).description).toBe('abcde');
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
  const evaluations = {
    value: [
      {
        configuration: {
          type: { id: 'cbdc66da-9728-4af8-aada-9a5a32e4a226', displayName: 'Status' },
        },
        status: 'rejected',
        context: { buildId: 77 },
      },
    ],
  };

  it("reads the PR's policy evaluations and statuses", async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': evaluations,
      'My%20Proj/_apis/git/repositories': { value: [] },
    });
    const checks = await getAdoPullRequestChecks(config, 'my repo', 8, 'P1');
    expect(seen.map((s) => s.path)).toEqual([
      `My%20Proj/_apis/policy/evaluations?artifactId=${encodeURIComponent('vstfs:///CodeReview/CodeReviewId/P1/8')}`,
      'My%20Proj/_apis/git/repositories/my%20repo/pullRequests/8/statuses',
    ]);
    expect(checks).not.toEqual([]);
    expect(JSON.stringify(checks)).toContain(`${PROJECT}/_build/results?buildId=77`);
  });

  const status = {
    state: 'failed',
    context: { genre: 'ci', name: 'lint' },
    targetUrl: 'https://ci',
  };

  it.each([403, 404])(
    'reads the statuses alone when the evaluations are refused with a %i',
    async (refusal) => {
      serve({
        'My%20Proj/_apis/policy/evaluations': new Refused(refusal),
        'My%20Proj/_apis/git/repositories': { value: [status] },
      });
      expect(await getAdoPullRequestChecks(config, 'r', 8, 'P1')).toEqual([
        { name: 'ci/lint', state: 'failing', url: 'https://ci' },
      ]);
    },
  );

  it("fails when its evaluations can't be read, though its statuses list none", async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(500),
      'My%20Proj/_apis/git/repositories': { value: [] },
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1')).rejects.toThrow();
  });

  it('fails when the evaluations answer the sign-in page, a refused token, not a refusal of them', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(403, 'text/html; charset=utf-8'),
      'My%20Proj/_apis/git/repositories': { value: [status] },
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1')).rejects.toThrow();
  });

  it('fails as a refused token when both reads are refused', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(401),
      'My%20Proj/_apis/git/repositories': new Refused(401),
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1')).rejects.toMatchObject({
      name: 'AdoRequestError',
      status: 401,
    });
  });

  it("fails as a refused token when one part is refused, over the other's outage", async () => {
    for (const [evaluated, statused] of [
      [new Refused(401), new Refused(500)],
      [new Refused(500), new Refused(401)],
    ]) {
      serve({
        'My%20Proj/_apis/policy/evaluations': evaluated,
        'My%20Proj/_apis/git/repositories': statused,
      });
      await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1')).rejects.toMatchObject({
        status: 401,
      });
    }
  });

  it("fails when its statuses can't be read, even refused, though its evaluations could", async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': evaluations,
      'My%20Proj/_apis/git/repositories': new Refused(403),
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1')).rejects.toThrow();
    await expect(getAdoPullRequestChecks(config, 'r', 8, undefined)).rejects.toThrow();
  });

  it('asks for no evaluations without the project id', async () => {
    serve({ 'My%20Proj/_apis/git/repositories': { value: [] } });
    await getAdoPullRequestChecks(config, 'r', 8, undefined);
    expect(seen.map((s) => s.path)).toEqual([
      'My%20Proj/_apis/git/repositories/r/pullRequests/8/statuses',
    ]);
  });
});

describe('readAdoPullRequestChecks', () => {
  const passingBuild = {
    value: [
      {
        configuration: {
          type: { id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' },
        },
        status: 'approved',
        context: { buildId: 77 },
      },
    ],
  };
  const lint = { state: 'succeeded', context: { genre: 'ci', name: 'lint' }, targetUrl: null };

  it('is complete when both parts read', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': passingBuild,
      'My%20Proj/_apis/git/repositories': { value: [lint] },
    });
    const read = await readAdoPullRequestChecks(config, 'r', 8, 'P1');
    expect(read.incomplete).toBe(false);
    expect(read.checks.map((c) => c.state)).toEqual(['passing', 'passing']);
  });

  it('answers the evaluations, incomplete, when the statuses fail', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': passingBuild,
      'My%20Proj/_apis/git/repositories': new Refused(500),
    });
    const read = await readAdoPullRequestChecks(config, 'r', 8, 'P1');
    expect(read.incomplete).toBe(true);
    expect(read.checks).toMatchObject([
      { state: 'passing', url: `${PROJECT}/_build/results?buildId=77` },
    ]);
  });

  it('answers none, incomplete, when both parts fail', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(500),
      'My%20Proj/_apis/git/repositories': new Refused(500),
    });
    expect(await readAdoPullRequestChecks(config, 'r', 8, 'P1')).toEqual({
      checks: [],
      incomplete: true,
    });
  });

  it('is complete when the evaluations are refused for good: that project has none to read', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(403),
      'My%20Proj/_apis/git/repositories': { value: [lint] },
    });
    expect(await readAdoPullRequestChecks(config, 'r', 8, 'P1')).toEqual({
      checks: [{ name: 'ci/lint', state: 'passing', url: null }],
      incomplete: false,
    });
  });
});
