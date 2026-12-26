import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import {
  DEFAULT_ISSUE_FILTER,
  type IssueDetail,
  type IssueFilter,
  type IssuePage,
  type IssueSummary,
} from '@shared/issues';
import type { Project } from '@shared/types';

/*
 * The Issues view's store as its module wires it: listings that hold the
 * PR lists' offer to connect, kept in step with the forge connection, and
 * the card actions that type into the task's prompt or link the item.
 */

const h = vi.hoisted(() => ({
  typeIntoTask: vi.fn((_taskId: string, _text: string) => Promise.resolve(true)),
  failure: vi.fn(),
}));
vi.mock('@renderer/features/conversation/browser', () => ({ typeIntoTask: h.typeIntoTask }));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: h.failure },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const { useProjects, checkForgeAgain, forgeConnectionChanged } =
  await import('@renderer/state/projects');
const { runInit } = await import('@renderer/platform');
const { issuesModule } = await import('../module');
const {
  addingIssues,
  issueDetail,
  issueFilterOptions,
  issueList,
  refreshIssues,
  toggleIssue,
  turnPage,
  turnedPage,
  useIssueRows,
  expandedIssues,
} = await import('../issueStore');
const { addIssueToPrompt, linkIssue, referenceIssue } = await import('../issueActions');

const ok = (data: unknown) => Promise.resolve({ success: true, data });
const fail = (code: string) => Promise.resolve({ success: false, error: code, code });
const settle = () => new Promise((r) => setTimeout(r, 0));

const three: IssueSummary = {
  provider: 'github',
  id: 3,
  title: 'Crash on start',
  url: 'https://github.com/acme/app/issues/3',
  state: 'Open',
  phase: 'active',
  stateColor: null,
  labels: [],
  author: null,
  assignees: [],
  createdAt: '2026-12-01T10:00:00Z',
  pullRequests: [],
};
const detail: IssueDetail = {
  ...three,
  body: 'It crashes.',
  sections: [],
  comments: [],
  earlierComments: 0,
};
const task = { id: 't1', projectId: 'p1' };
const openKey = { projectId: 'p1', filter: DEFAULT_ISSUE_FILTER, query: '', page: 1 };
const onePage: IssuePage = { issues: [three], total: 1, capped: false };

/** The bridge's mocks, with the issue channels each test answers. */
type Api = ReturnType<typeof makeElectronApiMock> &
  Partial<Record<'issue:list' | 'issue:get' | 'issue:link' | 'issue:filterOptions', Mock>>;

let api: Api;
let stops: (() => void)[] = [];

beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
  useProjects.setState({
    projects: [{ id: 'p1', isGitRepo: true, gitRemote: 'git@github.com:acme/app.git' } as Project],
    tasksByProject: {},
  });
  issueList.clear();
  issueDetail.clear();
  issueFilterOptions.clear();
  useIssueRows.setState({ expanded: {}, adding: {}, turned: {} });
  vi.clearAllMocks();
  stops = [runInit(issuesModule.init)];
});
afterEach(() => {
  for (const stop of stops) stop();
  resetWindow();
});

/** Show p1's open list, main answering `reply`. */
async function shown(reply: () => Promise<unknown>) {
  api['issue:list'] = vi.fn(reply);
  stops.push(issueList.subscribe(openKey, () => {}));
  await settle();
}

describe('issueList', () => {
  it("holds a forge CLI signed out as the PR lists' offer, any other failure as an error", async () => {
    await shown(() => fail('GH_SIGNED_OUT'));
    expect(issueList.get(openKey).data).toEqual({ unreachable: 'gh-signed-out' });
    api['issue:list'] = vi.fn(() => fail('UNKNOWN'));
    await issueList.refresh(openKey).catch(() => {});
    expect(issueList.get(openKey).status).toBe('error');
  });

  it('a refresh lists again and reads the text of the items shown again', async () => {
    await shown(() => ok(onePage));
    api['issue:get'] = vi.fn(() => ok(detail));
    stops.push(issueDetail.subscribe({ projectId: 'p1', id: 3 }, () => {}));
    await settle();
    refreshIssues(openKey);
    await settle();
    expect(api['issue:list']).toHaveBeenCalledTimes(2);
    expect(api['issue:get']).toHaveBeenCalledTimes(2);
  });
});

describe('issueDetail', () => {
  it('is read again each time its row expands, the text last read staying meanwhile', async () => {
    api['issue:get'] = vi.fn(() => ok(detail));
    const key = { projectId: 'p1', id: 3 };
    issueDetail.subscribe(key, () => {})();
    await settle();
    let answer!: (v: unknown) => void;
    api['issue:get'] = vi.fn(() => new Promise((r) => (answer = r)));
    stops.push(issueDetail.subscribe(key, () => {}));
    expect(api['issue:get']).toHaveBeenCalledTimes(1);
    expect(issueDetail.get(key).data).toEqual(detail);
    answer({ success: true, data: { ...detail, state: 'Closed' } });
    await settle();
    expect(issueDetail.get(key).data?.state).toBe('Closed');
  });
});

describe('kept in step with the forge connection', () => {
  it('once gh is signed in, the Check again of any view lists the issues', async () => {
    await shown(() => fail('GH_SIGNED_OUT'));
    api['github:checkAvailable'] = vi.fn(() => ok(true));
    api['issue:list'] = vi.fn(() => ok(onePage));
    await checkForgeAgain('p1');
    expect(issueList.get(openKey).data).toEqual(onePage);
  });

  it('a saved connection forgets the listing and lists again from nothing', async () => {
    await shown(() => fail('UNAUTHORIZED'));
    let answer!: (v: unknown) => void;
    api['issue:list'] = vi.fn(() => new Promise((r) => (answer = r)));
    forgeConnectionChanged('p1');
    // No offer kept meanwhile: it would outlive a connection that now works.
    expect(issueList.get(openKey).data).toBeUndefined();
    answer({ success: true, data: onePage });
    await settle();
    expect(issueList.get(openKey).data).toEqual(onePage);
  });

  it('Check again asks the listings shown or holding the offer, not every one kept', async () => {
    api['issue:list'] = vi.fn(({ query }: { query: string }) =>
      query === 'gone' ? ok(onePage) : fail('GH_SIGNED_OUT'),
    );
    const searched = { ...openKey, query: 'gone' };
    const offered = { ...openKey, query: 'kept' };
    // Each shown once, then left: kept, the one with its answer, the other with the offer.
    for (const key of [searched, offered]) issueList.subscribe(key, () => {})();
    await settle();
    stops.push(issueList.subscribe(openKey, () => {}));
    await settle();
    api['github:checkAvailable'] = vi.fn(() => ok(true));
    api['issue:list'].mockClear();
    await checkForgeAgain('p1');
    const asked = api['issue:list'].mock.calls.map(([key]) => (key as { query: string }).query);
    expect(asked.sort()).toEqual(['', 'kept']);
  });

  it('Check again reads what the filters offer too, once gh is signed in', async () => {
    api['issue:filterOptions'] = vi.fn(() => fail('GH_SIGNED_OUT'));
    stops.push(issueFilterOptions.subscribe('p1', () => {}));
    await settle();
    const options = { labels: [], people: ['ana'], kinds: [] };
    api['github:checkAvailable'] = vi.fn(() => ok(true));
    api['issue:filterOptions'] = vi.fn(() => ok(options));
    await checkForgeAgain('p1');
    expect(issueFilterOptions.get('p1').data).toEqual(options);
  });

  it('stops once its module does', async () => {
    await shown(() => fail('GH_SIGNED_OUT'));
    stops.shift()!();
    api['github:checkAvailable'] = vi.fn(() => ok(true));
    api['issue:list'] = vi.fn(() => ok(onePage));
    await checkForgeAgain('p1');
    expect(api['issue:list']).not.toHaveBeenCalled();
  });
});

describe('pages', () => {
  const pageOf = (taskId: string, listing: typeof openKey) =>
    turnedPage(useIssueRows.getState().turned[taskId], listing)?.page;

  it('are turned per task, and only of the listing they were turned in', () => {
    turnPage('t1', openKey, 3, 5);
    expect(pageOf('t1', openKey)).toBe(3);
    expect(pageOf('t2', openKey)).toBeUndefined();
    expect(pageOf('t1', { ...openKey, query: 'crash' })).toBeUndefined();
    const closed: IssueFilter = { ...DEFAULT_ISSUE_FILTER, state: 'closed' };
    expect(pageOf('t1', { ...openKey, filter: closed })).toBeUndefined();
  });

  /** Main answers every page with nothing on it, of `total` items in all. */
  const answers = async (page: number, total: number) => {
    api['issue:list'] = vi.fn(() => ok({ issues: [], total, capped: false }));
    await issueList.refresh({ ...openKey, page });
  };

  it('show the last there is while the one asked for lies past it', async () => {
    const searched = { query: 'crash' };
    turnPage('t1', openKey, 3, 3);
    turnPage('t2', openKey, 2, 3);
    turnPage('t3', { ...openKey, ...searched }, 3, 3);
    await answers(3, 50);
    expect(pageOf('t1', openKey)).toBe(2);
    expect(pageOf('t2', openKey)).toBe(2);
    expect(pageOf('t3', { ...openKey, ...searched })).toBe(3);
    await answers(2, 0);
    expect(pageOf('t1', openKey)).toBe(1);
    await answers(1, 60);
    expect(pageOf('t1', openKey)).toBe(3);
  });

  it('go by the page asked for last, however late an earlier one answers', async () => {
    turnPage('t1', openKey, 3, 3);
    let answerFirst!: (reply: unknown) => void;
    api['issue:list'] = vi.fn(() => new Promise((r) => (answerFirst = r)));
    const first = issueList.refresh(openKey);
    await answers(3, 50);
    answerFirst({ success: true, data: { issues: [], total: 60, capped: false } });
    await first;
    expect(pageOf('t1', openKey)).toBe(2);
  });

  it('go by an answer equal to the last one, too', async () => {
    await answers(3, 50);
    turnPage('t1', openKey, 3, 3);
    await answers(3, 50);
    expect(pageOf('t1', openKey)).toBe(2);
  });
});

describe('expanded rows', () => {
  it('are kept per task, each toggled on its own', () => {
    const other = { id: 't2', projectId: 'p1' };
    toggleIssue(task, 3);
    toggleIssue(task, 5);
    toggleIssue(other, 3);
    toggleIssue(task, 3);
    expect(expandedIssues(useIssueRows.getState(), 't1')).toEqual([5]);
    expect(expandedIssues(useIssueRows.getState(), 't2')).toEqual([3]);
    expect(expandedIssues(useIssueRows.getState(), 't3')).toEqual([]);
  });
});

describe("a row's text", () => {
  it('is read again as the row opens again, not as it folds, its card holding the text throughout', async () => {
    api['issue:get'] = vi.fn(() => ok(detail));
    toggleIssue(task, 3);
    stops.push(issueDetail.subscribe({ projectId: 'p1', id: 3 }, () => {}));
    await settle();
    expect(api['issue:get']).toHaveBeenCalledTimes(1);
    toggleIssue(task, 3);
    await settle();
    expect(api['issue:get']).toHaveBeenCalledTimes(1);
    toggleIssue(task, 3);
    expect(issueDetail.get({ projectId: 'p1', id: 3 }).data).toEqual(detail);
    await settle();
    expect(api['issue:get']).toHaveBeenCalledTimes(2);
  });
});

describe('card actions', () => {
  it('Reference in prompt types the #id and a space', async () => {
    await referenceIssue(task, three);
    expect(h.typeIntoTask).toHaveBeenCalledWith('t1', '#3 ');
  });

  it('Add to prompt reads the text first when Dash has none, then types it', async () => {
    api['issue:get'] = vi.fn(() => ok(detail));
    await addIssueToPrompt(task, three);
    expect(api['issue:get']).toHaveBeenCalledWith({ projectId: 'p1', id: 3 });
    const [, text] = h.typeIntoTask.mock.calls[0]!;
    expect(text).toContain('Issue #3: Crash on start');
    expect(text).toContain('It crashes.');
  });

  it('Add to prompt once per task and item at a time: a press while one is on its way does nothing', async () => {
    let answer!: (v: unknown) => void;
    api['issue:get'] = vi.fn(() => new Promise((r) => (answer = r)));
    const first = addIssueToPrompt(task, three);
    await addIssueToPrompt(task, three);
    expect(addingIssues(useIssueRows.getState(), 't1')).toEqual([3]);
    answer({ success: true, data: detail });
    await first;
    expect(api['issue:get']).toHaveBeenCalledTimes(1);
    expect(h.typeIntoTask).toHaveBeenCalledTimes(1);
    expect(addingIssues(useIssueRows.getState(), 't1')).toEqual([]);
  });

  it('Add to prompt types nothing and says why when the text cannot be read', async () => {
    api['issue:get'] = vi.fn(() => fail('NOT_FOUND'));
    await addIssueToPrompt(task, three);
    expect(h.typeIntoTask).not.toHaveBeenCalled();
    expect(h.failure).toHaveBeenCalledWith('Could not read #3', expect.anything());
  });

  it('Link to task asks main by id alone, and says why it failed', async () => {
    api['issue:link'] = vi.fn(() => ok(undefined));
    await linkIssue(task, three);
    expect(api['issue:link']).toHaveBeenCalledWith({ taskId: 't1', id: 3 });
    expect(h.failure).not.toHaveBeenCalled();
    api['issue:link'] = vi.fn(() => fail('REMOTE'));
    await linkIssue(task, three);
    expect(h.failure).toHaveBeenCalledWith('Could not link #3 to the task', expect.anything());
  });
});
