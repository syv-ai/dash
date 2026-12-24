// A stand-in Azure DevOps for the smoke fixture's third project, whose remote
// is on dev.azure.com: the instance sends that organization's requests here
// (DASH_ADO_ORIGIN, honoured by a dev run only), so nothing reaches Azure and
// the `az` stub's token goes nowhere real. Every answer names the tenant, as
// Azure DevOps' do; a request without the stub's token is refused, as an
// anonymous one is. With it, the pull-request listing has PR #9 from the
// task's `feature` branch, its one iteration naming that checkout's commits
// (so review mode opens on it) and its checks only partly read: a build policy
// that passed, and a statuses read that fails (connectForge.mjs checks how
// review mode says so). A work-item query finds `FAKE_ADO_WORK_ITEMS`, then
// `FAKE_ADO_BACKLOG`, up to its `$top`, but for two filters: those closed are
// none, those assigned to the token's person the first alone. Each is readable
// with its comments, their types' states and the project's tags read, and every
// other read is empty.

import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { FAKE_ADO_TOKEN } from '../instance/fixture.mjs';

/** The tenant the stand-in names: what `az login --tenant` should carry. */
export const FAKE_ADO_TENANT = '5d1e2f3a-4b5c-4d6e-8f70-81920a1b2c3d';
/** The PR the listing has. */
export const FAKE_ADO_PR = { number: 9, title: 'Smoke ADO PR' };

/** A build policy that passed, as `_apis/policy/evaluations` answers it. */
const PASSING_BUILD = {
  configuration: {
    type: { id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' },
    settings: { displayName: 'Smoke build' },
  },
  status: 'approved',
  context: { buildId: 1 },
};

const PR = {
  pullRequestId: FAKE_ADO_PR.number,
  title: FAKE_ADO_PR.title,
  status: 'active',
  isDraft: false,
  sourceRefName: 'refs/heads/feature',
  targetRefName: 'refs/heads/main',
  createdBy: { displayName: 'Smoke' },
  repository: { project: { id: 'smoke-project-id' } },
};

/** The first work items every query finds; the first has a comment. */
export const FAKE_ADO_WORK_ITEMS = [
  {
    id: 11,
    title: 'Smoke work item',
    type: 'User Story',
    state: 'Active',
    author: 'Smoke Author',
    assignee: 'Smoke',
    tags: 'smoke; design',
    prs: [FAKE_ADO_PR.number],
    description: '<div>The smoke work item body.</div>',
    acceptanceCriteria: '<ul><li>It smokes</li></ul>',
    comments: [
      { author: 'Smoke', createdDate: '2026-12-01T10:00:00Z', text: '<p>A smoke comment.</p>' },
    ],
  },
  {
    id: 12,
    title: 'Second smoke work item',
    type: 'Bug',
    state: 'New',
    author: 'Smoke',
    prs: [],
    description: '',
    acceptanceCriteria: '',
    comments: [],
  },
];

/** Older work items: enough for a second page of the Issues view. */
export const FAKE_ADO_BACKLOG = Array.from({ length: 25 }, (_, i) => ({
  id: 125 - i,
  title: `Backlog work item ${125 - i}`,
  type: 'User Story',
  state: 'New',
  author: 'Smoke',
  prs: [],
  description: '',
  acceptanceCriteria: '',
  comments: [],
}));
/** The project's tags. */
const TAGS = ['design', 'later', 'smoke'].map((name) => ({ name }));

/** The items a work-item query finds. */
function queried(wiql) {
  if (/\[System\.State\] IN /.test(wiql)) return [];
  return wiql.includes('[System.AssignedTo] = @Me') ? workItems().slice(0, 1) : workItems();
}

/** Read when asked: a demo adds its own items. */
const workItems = () => [...FAKE_ADO_WORK_ITEMS, ...FAKE_ADO_BACKLOG];

/** The states of every type, as the Agile process has them. */
const STATES = [
  { name: 'New', color: 'b2b2b2', category: 'Proposed' },
  { name: 'Active', color: '007acc', category: 'InProgress' },
  { name: 'Resolved', color: 'ff9d00', category: 'Resolved' },
  { name: 'Closed', color: '339933', category: 'Completed' },
  { name: 'Removed', color: 'ffffff', category: 'Removed' },
];
const WORK_ITEM_TYPES = ['User Story', 'Bug'].map((name) => ({ name, states: STATES }));

/** A work item as `_apis/wit/workitems` answers it. */
const rawWorkItem = (item, origin) => ({
  id: item.id,
  fields: {
    // The fixture's project: main keeps an id search's item only in it.
    'System.TeamProject': 'smoke-3',
    'System.Title': item.title,
    'System.WorkItemType': item.type,
    'System.State': item.state,
    'System.CreatedBy': { displayName: item.author },
    'System.CreatedDate': '2026-12-01T09:00:00Z',
    'System.AssignedTo': item.assignee && { displayName: item.assignee },
    'System.Tags': item.tags,
    'System.Description': item.description,
    'Microsoft.VSTS.Common.AcceptanceCriteria': item.acceptanceCriteria,
  },
  _links: { html: { href: `${origin}/dash-smoke/smoke-3/_workitems/edit/${item.id}` } },
  relations: item.prs.map((number) => ({
    rel: 'ArtifactLink',
    url: `vstfs:///Git/PullRequestId/smoke-project-id%2Fsmoke-repo-id%2F${number}`,
    attributes: { name: 'Pull Request' },
  })),
});

/**
 * Start the stand-in on a free local port; resolves with its origin and `close`.
 * `checkout`: the git folder of the PR's branch, whose `feature` and `main` tips
 * its iteration names.
 */
export function startFakeAdo({ checkout }) {
  const tip = (ref) =>
    execFileSync('git', ['rev-parse', ref], { cwd: checkout, encoding: 'utf8' }).trim();
  // Read when asked: the checkout's tips are the ones it has then.
  const iteration = () => ({
    id: 1,
    sourceRefCommit: { commitId: tip('feature') },
    commonRefCommit: { commitId: tip('main') },
  });
  const server = createServer(async (req, res) => {
    const json = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'x-vss-resourcetenant': FAKE_ADO_TENANT,
      });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${FAKE_ADO_TOKEN}`) {
      json(401, { message: 'TF400813: The user is not authorized to access this resource.' });
      return;
    }
    const origin = `http://${req.headers.host}`;
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;
    const comments = path.match(/\/_apis\/wit\/workitems\/(\d+)\/comments$/i);
    if (path.endsWith('/_apis/connectionData')) {
      json(200, { authenticatedUser: { id: '6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293' } });
    } else if (/\/pullrequests$/i.test(path)) {
      json(200, { count: 1, value: [PR] });
    } else if (/\/pullrequests\/\d+$/i.test(path)) {
      json(200, PR);
    } else if (/\/pullrequests\/\d+\/iterations$/i.test(path)) {
      json(200, { count: 1, value: [iteration()] });
    } else if (/\/_apis\/policy\/evaluations$/i.test(path)) {
      json(200, { count: 1, value: [PASSING_BUILD] });
    } else if (/\/pullrequests\/\d+\/statuses$/i.test(path)) {
      json(500, { message: 'The smoke stand-in fails this read.' });
    } else if (/\/_apis\/wit\/wiql$/i.test(path)) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const top = Number(url.searchParams.get('$top') ?? Infinity);
      json(200, {
        workItems: queried(JSON.parse(body).query)
          .slice(0, top)
          .map(({ id }) => ({ id })),
      });
    } else if (/\/_apis\/wit\/tags$/i.test(path)) {
      json(200, { count: TAGS.length, value: TAGS });
    } else if (/\/_apis\/wit\/workitemtypes$/i.test(path)) {
      json(200, { count: WORK_ITEM_TYPES.length, value: WORK_ITEM_TYPES });
    } else if (/\/_apis\/wit\/workitems$/i.test(path)) {
      const ids = (url.searchParams.get('ids') ?? '').split(',').map(Number);
      const items = workItems().filter((item) => ids.includes(item.id));
      json(200, { count: items.length, value: items.map((item) => rawWorkItem(item, origin)) });
    } else if (comments) {
      const item = workItems().find(({ id }) => id === Number(comments[1]));
      const list = (item?.comments ?? []).map((c, i) => ({
        id: i + 1,
        text: c.text,
        createdBy: { displayName: c.author },
        createdDate: c.createdDate,
      }));
      json(200, { totalCount: list.length, count: list.length, comments: [...list].reverse() });
    } else {
      json(200, { count: 0, value: [] });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
