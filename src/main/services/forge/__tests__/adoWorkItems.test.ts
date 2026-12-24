import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ISSUE_FILTER, type IssueFilter } from '@shared/issues';
import type * as AdoWorkItems from '../adoWorkItems';
import '../adoWorkItems';

const config = {
  organizationUrl: 'https://dev.azure.com/org/',
  project: 'My Proj',
  auth: { kind: 'pat' as const, pat: 'p' },
};
const PROJECT = 'https://dev.azure.com/org/My%20Proj';

/** The first page of the open work items. */
const OPEN = { query: '', filter: DEFAULT_ISSUE_FILTER, page: 1 };

/** The URLs asked, past the organization, and the WIQL sent. */
let asked: string[];
let queries: string[];

/** Answers each request with the first route its path starts with; 404 otherwise. */
function serve(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace('https://dev.azure.com/org/', '');
      asked.push(path);
      if (init.body) queries.push((JSON.parse(init.body as string) as { query: string }).query);
      const key = Object.keys(routes).find((k) => path.startsWith(k));
      return new Response(key === undefined ? '' : JSON.stringify(routes[key]), {
        status: key === undefined ? 404 : 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

const workItem = (id: number, title: string, fields: Record<string, unknown> = {}) => ({
  id,
  fields: {
    'System.TeamProject': 'My Proj',
    'System.Title': title,
    'System.State': 'Active',
    'System.WorkItemType': 'Task',
    'System.AssignedTo': { displayName: 'Ada' },
    'System.CreatedBy': { displayName: 'Bo' },
    'System.CreatedDate': '2026-12-01T10:00:00Z',
    'System.Tags': 'a; b',
    ...fields,
  },
  _links: { html: { href: `https://ado/wi/${id}` } },
  relations: [] as { rel: string; url: string }[],
});

/** A process where a Task's Active is under way, but a Risk's ends it. */
const TYPES = {
  value: [
    {
      name: 'Task',
      states: [
        { name: 'To Do', color: 'b2b2b2', category: 'Proposed' },
        { name: 'Active', color: '007ACC', category: 'InProgress' },
        { name: 'Shipped', color: '339933', category: 'Completed' },
        { name: 'Removed', color: 'ffffff', category: 'Removed' },
      ],
    },
    { name: 'Risk', states: [{ name: 'Active', color: '339933', category: 'Completed' }] },
  ],
};

let listAdoWorkItems: typeof AdoWorkItems.listAdoWorkItems;
let searchAdoWorkItems: typeof AdoWorkItems.searchAdoWorkItems;
let getAdoWorkItemDetail: typeof AdoWorkItems.getAdoWorkItemDetail;
let readAdoIssueFilterOptions: typeof AdoWorkItems.readAdoIssueFilterOptions;
beforeEach(async () => {
  asked = [];
  queries = [];
  // A project's states are kept once read: each test starts with none.
  vi.resetModules();
  ({ listAdoWorkItems, searchAdoWorkItems, getAdoWorkItemDetail, readAdoIssueFilterOptions } =
    await import('../adoWorkItems'));
});
afterEach(() => vi.unstubAllGlobals());

describe('listAdoWorkItems', () => {
  /** The project's one listed item, in a process that reads, or doesn't. */
  const listing = async (item: ReturnType<typeof workItem>, types: unknown = TYPES) => {
    serve({
      ...(types ? { 'My%20Proj/_apis/wit/workitemtypes': types } : {}),
      'My%20Proj/_apis/wit/wiql': { workItems: [{ id: item.id }] },
      'My%20Proj/_apis/wit/workitems?': { value: [item] },
    });
    return (await listAdoWorkItems(config, OPEN)).issues[0]!;
  };

  it('gives a work item with its people, date, uncoloured tags and its state as its process colours it', async () => {
    expect(await listing(workItem(3, 'One'))).toEqual({
      provider: 'ado',
      id: 3,
      title: 'One',
      url: 'https://ado/wi/3',
      state: 'Active',
      phase: 'active',
      stateColor: '#007acc',
      kind: 'Task',
      labels: [
        { name: 'a', color: null },
        { name: 'b', color: null },
      ],
      author: { name: 'Bo', url: null },
      assignees: [{ name: 'Ada', url: null }],
      createdAt: '2026-12-01T10:00:00Z',
      pullRequests: [],
    });
  });

  describe('in pages', () => {
    /** Pages of a query that finds `count` work items, 1 the newest. */
    const paged = (count: number) => {
      const ids = Array.from({ length: count }, (_, i) => i + 1);
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          const { pathname, searchParams } = new URL(url);
          asked.push(pathname);
          const read = (searchParams.get('ids') ?? '').split(',').map(Number);
          const top = Number(searchParams.get('$top') ?? Infinity);
          const answer = pathname.endsWith('/wiql')
            ? { workItems: ids.slice(0, top).map((id) => ({ id })) }
            : { value: pathname.endsWith('/workitems') ? read.map((id) => workItem(id, 'x')) : [] };
          return new Response(JSON.stringify(answer), {
            headers: { 'content-type': 'application/json' },
          });
        }),
      );
      return async (page: number) => {
        const { issues, ...rest } = await listAdoWorkItems(config, { ...OPEN, page });
        return { ids: issues.map((i) => i.id), ...rest };
      };
    };

    it('cuts the page asked for out of what the query found', async () => {
      const page = paged(54);
      expect((await page(1)).ids).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
      expect(await page(3)).toEqual({ ids: [51, 52, 53, 54], total: 54, capped: false });
    });

    it('answers a page past the last with none and the count, reading no item', async () => {
      expect(await paged(50)(3)).toEqual({ ids: [], total: 50, capped: false });
      expect(asked.filter((path) => path.endsWith('/workitems'))).toEqual([]);
    });

    it('counts no more than its pages reach, saying there are more', async () => {
      expect(await paged(1000)(40)).toMatchObject({ total: 1000, capped: false });
      expect(await paged(4000)(40)).toMatchObject({ total: 1000, capped: true });
    });
  });

  /** The conditions of the query for what `over` lets through and `query` matches. */
  const conditions = async (over: Partial<IssueFilter>, query = '') => {
    serve({ 'My%20Proj/_apis/wit/wiql': { workItems: [] } });
    queries = [];
    await listAdoWorkItems(config, {
      ...OPEN,
      filter: { ...DEFAULT_ISSUE_FILTER, ...over },
      query,
    });
    return queries.map(
      (q) => q.match(/WHERE \[System\.TeamProject\] = @project(?: AND )?(.*) ORDER BY/)![1],
    );
  };

  it.each<[Partial<IssueFilter>, string]>([
    [{}, ''],
    [{ assignee: 'me' }, '[System.AssignedTo] = @Me'],
    [{ assignee: 'none' }, "[System.AssignedTo] = ''"],
    [{ author: 'me' }, '[System.CreatedBy] = @Me'],
    [{ author: { name: "O'Hara" } }, "[System.CreatedBy] = 'O''Hara'"],
    [{ labels: ["it's", 'ui'] }, "[System.Tags] CONTAINS 'it''s' AND [System.Tags] CONTAINS 'ui'"],
    [{ kind: 'User Story' }, "[System.WorkItemType] = 'User Story'"],
  ])('asks for what the filter %j lets through', async (over, wiql) => {
    expect(await conditions({ state: 'all', ...over })).toEqual([wiql]);
  });

  it('keeps a title search to the filter, and an id to none of it', async () => {
    expect(await conditions({ state: 'all', assignee: 'me' }, 'crash')).toEqual([
      "[System.AssignedTo] = @Me AND [System.Title] CONTAINS 'crash'",
    ]);
    expect((await conditions({ assignee: 'me' }, '#12'))[0]).toBe('[System.Id] = 12');
  });

  it('lists the newest created first', async () => {
    await listing(workItem(3, 'One'));
    expect(queries[0]).toMatch(/ORDER BY \[System\.CreatedDate\] DESC$/);
  });

  it("reads where a state stands from its own type's process, not from its name", async () => {
    const phaseOf = async (type: string, state: string) =>
      (await listing(workItem(3, 'x', { 'System.WorkItemType': type, 'System.State': state })))
        .phase;
    expect(await phaseOf('Task', 'To Do')).toBe('proposed');
    expect(await phaseOf('Task', 'Shipped')).toBe('completed');
    expect(await phaseOf('Task', 'Removed')).toBe('dropped');
    expect(await phaseOf('Risk', 'Active')).toBe('completed');
    expect(await phaseOf('Task', 'Unheard of')).toBe('active');
  });

  /** Whether the WIQL for items in `state` lets through an item of `type` standing at `at`. */
  const passes = (wiql: string, type: string, at: string): boolean => {
    const where = wiql.match(/@project AND (.*) ORDER BY/)![1]!;
    const script = where
      .replace(/\[System\.(\w+)\] (NOT )?IN \((.*?)\)/g, (_, field, not, names: string) => {
        const listed = names.split(', ').includes(`'${field === 'State' ? at : type}'`);
        return String(listed !== Boolean(not));
      })
      .replace(/ AND /g, ' && ')
      .replace(/ OR /g, ' || ');
    expect(script).toMatch(/^(?:true|false|&&|\|\||[() ])+$/);
    return new Function(`return ${script}`)() as boolean;
  };
  /** Whether the open listing has such an item; the closed one must have it exactly when not. */
  const listsOpen = async (type: string, at: string): Promise<boolean> => {
    queries = [];
    await listAdoWorkItems(config, OPEN);
    await listAdoWorkItems(config, {
      ...OPEN,
      filter: { ...DEFAULT_ISSUE_FILTER, state: 'closed' },
    });
    const [open, closed] = queries.map((wiql) => passes(wiql, type, at));
    expect(closed).toBe(!open);
    return open!;
  };

  it("leaves out the items in a state that ends their own type, not another's of the same name", async () => {
    await listing(workItem(3, 'One'), {
      value: [
        ...['Bug', 'Task'].map((name) => ({
          name,
          states: [
            { name: 'Active', category: 'InProgress' },
            { name: 'Closed', category: 'Completed' },
          ],
        })),
        {
          name: 'Door',
          states: [
            { name: 'Closed', category: 'InProgress' },
            { name: 'Sold', category: 'Completed' },
          ],
        },
        { name: 'Unread' },
      ],
    });
    const open = async (type: string, states: string[]) => {
      const listed: string[] = [];
      for (const at of states) if (await listsOpen(type, at)) listed.push(at);
      return listed;
    };
    expect(await open('Bug', ['Active', 'Closed'])).toEqual(['Active']);
    expect(await open('Task', ['Active', 'Closed'])).toEqual(['Active']);
    expect(await open('Door', ['Closed', 'Sold'])).toEqual(['Closed']);
    // By the default processes' names, for a type whose states weren't read.
    expect(await open('Unread', ['Active', 'Closed', 'Done'])).toEqual(['Active']);
    expect(await open('Unheard of', ['Active', 'Removed'])).toEqual(['Active']);
  });

  it('keeps its query within the 32K characters Azure DevOps takes, however many types there are', async () => {
    const value = Array.from({ length: 300 }, (_, i) => ({
      name: `Type ${i} ${'x'.repeat(100)}`,
      states: [{ name: `Ended ${i}`, category: 'Completed' }],
    }));
    await listing(workItem(3, 'One'), { value });
    expect(queries[0]!.length).toBeLessThan(32_000);
    expect(await listsOpen('Task', 'Active')).toBe(true);
    expect(await listsOpen('Task', 'Closed')).toBe(false);
  });

  it('leaves room in those characters for the labels and people asked for too', async () => {
    const value = Array.from({ length: 90 }, (_, i) => ({
      name: `Type ${i} ${'x'.repeat(100)}`,
      states: [{ name: `Ended ${i}`, category: 'Completed' }],
    }));
    await listing(workItem(3, 'One'), { value });
    expect(queries[0]).toContain('Type 89');
    const labels = Array.from({ length: 12 }, (_, i) => `${i}${'y'.repeat(398)}`);
    const filter: IssueFilter = { ...DEFAULT_ISSUE_FILTER, labels, assignee: 'me', author: 'me' };
    await listAdoWorkItems(config, { ...OPEN, filter });
    expect(queries[1]).toContain(labels[11]);
    expect(queries[1]!.length).toBeLessThan(32_000);
  });

  it("goes by the default processes' closed states, uncoloured, when the types can't be read", async () => {
    const item = await listing(workItem(3, 'x', { 'System.State': 'Done' }), null);
    expect(item).toMatchObject({ phase: 'completed', stateColor: null });
    expect(queries[0]).toContain("[System.State] NOT IN ('Closed', 'Removed', 'Done')");
  });

  it("reads a project's states once for several listings, and again after a failed read", async () => {
    const reads = () => asked.filter((path) => path.includes('workitemtypes')).length;
    await listing(workItem(3, 'One'), null);
    await listing(workItem(3, 'One'));
    expect(reads()).toBe(2);
    await listing(workItem(3, 'One'));
    expect(reads()).toBe(2);
  });

  it('finds its linked PRs, newest first, among its links to commits and other items', async () => {
    const item = workItem(3, 'One');
    item.relations = [
      { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://ado/_apis/wit/workItems/5' },
      { rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/proj-id%2Frepo-id%2F21' },
      { rel: 'ArtifactLink', url: 'vstfs:///Git/Commit/proj-id%2Frepo-id%2Fabc' },
      { rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/proj-id%2frepo-id%2f34' },
    ];
    expect((await listing(item)).pullRequests).toEqual([
      {
        number: 34,
        url: 'https://dev.azure.com/org/proj-id/_git/repo-id/pullrequest/34',
        state: null,
      },
      {
        number: 21,
        url: 'https://dev.azure.com/org/proj-id/_git/repo-id/pullrequest/21',
        state: null,
      },
    ]);
  });
});

describe('searchAdoWorkItems', () => {
  const PROCESS = { 'My%20Proj/_apis/wit/workitemtypes': TYPES };
  const wiql = { 'My%20Proj/_apis/wit/wiql': { workItems: [] } };
  const typeReads = () => asked.filter((path) => path.includes('workitemtypes')).length;
  const where = (query: string) => /WHERE (.*) ORDER BY/.exec(query)![1];

  it.each([
    ["by each type's own states", PROCESS, "NOT IN ('Removed', 'Shipped')"],
    [
      "by the default processes' where the types can't be read",
      {},
      "[System.State] NOT IN ('Closed', 'Removed', 'Done')",
    ],
  ])('lists as open what the Issues view does, %s', async (_, process, condition) => {
    serve({ ...process, ...wiql });
    await searchAdoWorkItems(config, ' ');
    await listAdoWorkItems(config, OPEN);
    expect(where(queries[0]!)).toBe(where(queries[1]!));
    expect(queries[0]).toContain(condition);
    expect(queries[0]).toMatch(/ORDER BY \[System\.ChangedDate\] DESC$/);
  });

  it("reads the project's types once for several listings, and none for a search, which finds closed ones too", async () => {
    serve({ ...PROCESS, ...wiql });
    await searchAdoWorkItems(config, 'crash');
    expect(typeReads()).toBe(0);
    await searchAdoWorkItems(config, '');
    await searchAdoWorkItems(config, '');
    expect(typeReads()).toBe(1);
  });
});

describe('readAdoIssueFilterOptions', () => {
  it("offers the project's tags that a query can name, and its types", async () => {
    serve({
      'My%20Proj/_apis/wit/tags': { value: [{ name: 'ui' }, { name: '@later' }, { name: 'auth' }] },
      'My%20Proj/_apis/wit/workitemtypes': TYPES,
    });
    expect(await readAdoIssueFilterOptions(config)).toEqual({
      labels: [
        { name: 'auth', color: null },
        { name: 'ui', color: null },
      ],
      people: [],
      kinds: ['Risk', 'Task'],
    });
  });
});

describe('readAdoIssueFilterOptions, a part of them refused', () => {
  it('still offers the types, saying why there are no tags', async () => {
    serve({ 'My%20Proj/_apis/wit/workitemtypes': TYPES });
    const options = await readAdoIssueFilterOptions(config);
    expect(options).toMatchObject({ labels: [], kinds: ['Risk', 'Task'] });
    expect(options.failed).toEqual({ labels: expect.stringMatching(/./) });
  });

  it('still offers the tags, saying why there are no types, and reads the types again when asked again', async () => {
    const tags = { 'My%20Proj/_apis/wit/tags': { value: [{ name: 'ui' }] } };
    serve(tags);
    const options = await readAdoIssueFilterOptions(config);
    expect(options).toMatchObject({ labels: [{ name: 'ui' }], kinds: [] });
    expect(options.failed).toEqual({ kinds: expect.stringMatching(/./) });
    serve({ ...tags, 'My%20Proj/_apis/wit/workitemtypes': TYPES });
    const again = await readAdoIssueFilterOptions(config);
    expect(again.kinds).toEqual(['Risk', 'Task']);
    expect(again.failed).toBeUndefined();
  });

  it("fails where the types can't be read either", async () => {
    serve({});
    await expect(readAdoIssueFilterOptions(config)).rejects.toMatchObject({ status: 404 });
  });
});

describe('getAdoWorkItemDetail', () => {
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
});
