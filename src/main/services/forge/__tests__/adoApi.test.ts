import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAdoPullRequestChecks,
  getAdoWorkItem,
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

/** A route's answer of an HTTP error, with a JSON body as Azure DevOps sends one. */
class Refused {
  constructor(
    readonly status: number,
    readonly contentType = 'application/json',
  ) {}
}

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
      const answer = routes[key];
      if (answer instanceof Refused) {
        return new Response('{"message":"refused"}', {
          status: answer.status,
          headers: { 'content-type': answer.contentType },
        });
      }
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

  it("falls back to a title search when the id doesn't exist, keeping only safe characters", async () => {
    serve({
      'My%20Proj/_apis/wit/wiql': { workItems: [{ id: 3 }] },
      'My%20Proj/_apis/wit/workitems?ids=3&': { value: [workItem(3, 'Found')] },
    });
    expect((await searchAdoWorkItems(config, '42')).map((i) => i.id)).toEqual([3]);
    await searchAdoWorkItems(config, "it's <bad>");
    const queries = seen.filter((s) => s.method === 'POST').map((s) => s.body);
    expect(queries).toEqual([
      {
        query:
          "SELECT [System.Id] FROM WorkItems WHERE [System.Title] CONTAINS '42' ORDER BY [System.ChangedDate] DESC",
      },
      {
        query:
          "SELECT [System.Id] FROM WorkItems WHERE [System.Title] CONTAINS 'its bad' ORDER BY [System.ChangedDate] DESC",
      },
    ]);
  });

  it('lists open items for an empty query, and none when nothing matches', async () => {
    serve({ 'My%20Proj/_apis/wit/wiql': { workItems: [] } });
    expect(await searchAdoWorkItems(config, ' ')).toEqual([]);
    expect(seen[0]!.body).toEqual({
      query:
        "SELECT [System.Id] FROM WorkItems WHERE [System.State] <> 'Closed' AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC",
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
    const checks = await getAdoPullRequestChecks(config, 'my repo', 8, 'P1', 'whole');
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
      expect(await getAdoPullRequestChecks(config, 'r', 8, 'P1', 'whole')).toEqual([
        { name: 'ci/lint', state: 'failing', url: 'https://ci' },
      ]);
    },
  );

  it("fails when its evaluations can't be read, though its statuses list none", async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(500),
      'My%20Proj/_apis/git/repositories': { value: [] },
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1', 'whole')).rejects.toThrow();
  });

  it('fails when the evaluations answer the sign-in page, a refused token, not a refusal of them', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(403, 'text/html; charset=utf-8'),
      'My%20Proj/_apis/git/repositories': { value: [status] },
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1', 'whole')).rejects.toThrow();
  });

  it('read partially, answers what could be read, whichever part failed', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(500),
      'My%20Proj/_apis/git/repositories': { value: [status] },
    });
    const lint = { name: 'ci/lint', state: 'failing', url: 'https://ci' };
    expect(await getAdoPullRequestChecks(config, 'r', 8, 'P1', 'partial')).toEqual([lint]);
    serve({
      'My%20Proj/_apis/policy/evaluations': evaluations,
      'My%20Proj/_apis/git/repositories': new Refused(500),
    });
    expect(await getAdoPullRequestChecks(config, 'r', 8, 'P1', 'partial')).toMatchObject([
      { url: `${PROJECT}/_build/results?buildId=77` },
    ]);
  });

  it('fails as a refused token when both reads are refused', async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': new Refused(401),
      'My%20Proj/_apis/git/repositories': new Refused(401),
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1', 'whole')).rejects.toMatchObject({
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
      await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1', 'whole')).rejects.toMatchObject({
        status: 401,
      });
    }
  });

  it("fails when its statuses can't be read, even refused, though its evaluations could", async () => {
    serve({
      'My%20Proj/_apis/policy/evaluations': evaluations,
      'My%20Proj/_apis/git/repositories': new Refused(403),
    });
    await expect(getAdoPullRequestChecks(config, 'r', 8, 'P1', 'whole')).rejects.toThrow();
    await expect(getAdoPullRequestChecks(config, 'r', 8, undefined, 'whole')).rejects.toThrow();
  });

  it('asks for no evaluations without the project id', async () => {
    serve({ 'My%20Proj/_apis/git/repositories': { value: [] } });
    await getAdoPullRequestChecks(config, 'r', 8, undefined, 'whole');
    expect(seen.map((s) => s.path)).toEqual([
      'My%20Proj/_apis/git/repositories/r/pullRequests/8/statuses',
    ]);
  });
});
