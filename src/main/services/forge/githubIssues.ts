import { caught } from '@shared/caught';
import {
  ISSUE_PAGE_SIZE,
  ISSUE_RESULT_CAP,
  type IssueAsk,
  type IssueComment,
  type IssueDetail,
  type IssueFilter,
  type IssueFilterOptions,
  type IssuePage,
  type IssuePerson,
  type IssuePhase,
  type IssuePr,
  type IssueSummary,
  type PersonFilter,
} from '@shared/issues';
import type { PrState } from '@shared/pr';
import { IpcError } from '@main/utils/errors';
import { forgeColor } from './forgeColor';
import { failedGqlAnswer, ghGql, ghRest, readGithubCheckoutRepoUrl } from './githubCli';
import { withoutHtmlComments } from './markdownScan';

/** How many of an issue's comments a detail carries: the newest. */
const COMMENTS_SHOWN = 50;

/** An issue with its text and newest comments, as `getGithubIssueDetail` reads it. */
const ISSUE_DETAIL_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      number title state stateReason body url createdAt
      author { login url }
      labels(first: 100) { nodes { name color } }
      assignees(first: 100) { nodes { login url } }
      comments(last: ${COMMENTS_SHOWN}) {
        totalCount
        nodes { id author { login } body createdAt isMinimized }
      }
    }
  }
}`;

/**
 * A page of the checkout's issues `filter` lets through, newest first, or of
 * those matching `query`, GitHub's best match first unless it sorts them itself. Read from
 * GitHub's search index, which can lag: an issue just opened may be missing for
 * a moment, one just closed still there. Accepted, as the index also gives how
 * many match and their further pages, which GitHub's plain issue list doesn't.
 */
export async function listGithubIssues(
  cwd: string,
  { query, filter, page }: IssueAsk,
): Promise<IssuePage> {
  const repoUrl = await readGithubCheckoutRepoUrl(cwd);
  const repo = repoUrl && URL.parse(repoUrl)?.pathname.slice(1);
  if (!repo) throw new IpcError("GitHub didn't say which repository this folder is of", 'REMOTE');
  const found = (await ghRest(cwd, 'GET', 'search/issues', {
    q: `repo:${repo} ${githubIssueQuery(filter, query)}`,
    per_page: String(ISSUE_PAGE_SIZE),
    page: String(page),
  })) as { total_count: number; items?: RawRestIssue[] };
  const issues = found.items ?? [];
  const linked = await linkedPullRequests(
    cwd,
    issues.map((issue) => issue.number),
  );
  return {
    issues: issues.map((issue) =>
      issueSummary(
        {
          number: issue.number,
          title: issue.title,
          url: issue.html_url,
          state: issue.state,
          stateReason: issue.state_reason,
          createdAt: issue.created_at,
          labels: issue.labels,
          author: restPerson(issue.user),
          assignees: people((issue.assignees ?? []).map(restPerson)),
        },
        linked?.get(issue.number) ?? null,
      ),
    ),
    total: Math.min(found.total_count, ISSUE_RESULT_CAP),
    capped: found.total_count > ISSUE_RESULT_CAP,
  };
}

/** The issues `filter` lets through and `text` matches, in GitHub's search
 *  syntax: `text` goes as typed, so its own qualifiers count. */
function githubIssueQuery({ state, assignee, author, labels }: IssueFilter, text: string): string {
  return [
    'is:issue',
    state === 'all' ? '' : `is:${state}`,
    personQualifier('assignee', assignee),
    personQualifier('author', author),
    ...labels.map((label) => `label:"${label.replace(/"/g, '\\"')}"`),
    text.trim() || 'sort:created-desc',
  ]
    .filter(Boolean)
    .join(' ');
}

function personQualifier(role: 'assignee' | 'author', person: PersonFilter): string {
  if (person === 'anyone') return '';
  if (person === 'none') return `no:${role}`;
  return `${role}:${person === 'me' ? '@me' : person.name}`;
}

/** What the checkout's issues can be filtered by: its labels, and who can be assigned one. */
export async function readGithubIssueFilterOptions(cwd: string): Promise<IssueFilterOptions> {
  const [labels, people] = await Promise.all([
    allPages<{ name: string; color: string }>(cwd, 'repos/{owner}/{repo}/labels'),
    allPages<{ login: string }>(cwd, 'repos/{owner}/{repo}/assignees'),
  ]);
  return {
    labels: labels.map(({ name, color }) => ({ name, color: forgeColor(color) })),
    people: people.map(({ login }) => login),
    kinds: [],
  };
}

/** The most pages of a list `allPages` reads: past a thousand it isn't one to pick from. */
const MAX_OPTION_PAGES = 10;

/** A REST list, its pages of 100 one after the other. */
async function allPages<T>(cwd: string, path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= MAX_OPTION_PAGES; page++) {
    const fields = { per_page: '100', page: String(page) };
    const items = (await ghRest(cwd, 'GET', path, fields)) as T[];
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

/** An issue with its body and newest comments, oldest first, minimized ones left out. */
export async function getGithubIssueDetail(cwd: string, number: number): Promise<IssueDetail> {
  // GraphQL, not `gh issue view --json comments`, which pages in every comment
  // of a long thread, past any buffer.
  const [data, linked] = await Promise.all([
    ghGql(cwd, ISSUE_DETAIL_QUERY, { owner: '{owner}', repo: '{repo}', number }),
    linkedPullRequests(cwd, [number]),
  ]);
  const raw = (data.repository as { issue?: RawGqlIssue | null } | null | undefined)?.issue;
  if (!raw) throw new IpcError(`Issue #${number} not found`, 'NOT_FOUND');
  const page = nodes(raw.comments);
  return {
    ...issueSummary(
      {
        ...raw,
        labels: nodes(raw.labels),
        author: gqlPerson(raw.author),
        assignees: people(nodes(raw.assignees).map(gqlPerson)),
      },
      linked?.get(number) ?? null,
    ),
    body: withoutHtmlComments(raw.body ?? ''),
    sections: [],
    comments: page.filter((c) => !c.isMinimized).map(githubComment),
    earlierComments: Math.max(0, (raw.comments?.totalCount ?? page.length) - page.length),
  };
}

/**
 * Per issue number, the PRs in its Development section, newest first, an issue
 * whose PRs can't be read left out; null when none can. A read of its own: a
 * GitHub Enterprise Server without the field (it came in 3.19) refuses the
 * whole query that asks for it.
 */
async function linkedPullRequests(
  cwd: string,
  numbers: number[],
): Promise<Map<number, IssuePr[]> | null> {
  if (numbers.length === 0) return new Map();
  const issues = numbers.map(
    (n) => `i${n}: issue(number: ${n}) {
      closedByPullRequestsReferences(first: 20, includeClosedPrs: true) {
        nodes { number url state isDraft }
      }
    }`,
  );
  const query = `query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    ${issues.join('\n    ')}
  }
}`;
  const data = await ghGql(cwd, query, { owner: '{owner}', repo: '{repo}' }).catch(
    (err: unknown) => {
      // One issue GitHub can't resolve fails the call; the others' PRs are in its answer.
      caught('githubIssues.linkedPrs', err);
      return failedGqlAnswer(err)?.data;
    },
  );
  const repository = data?.repository as
    | Record<string, { closedByPullRequestsReferences?: Connection<RawPr> | null } | null>
    | null
    | undefined;
  if (!repository) return null;
  return new Map(
    numbers.flatMap((n): [number, IssuePr[]][] => {
      const linked = repository[`i${n}`]?.closedByPullRequestsReferences;
      if (!linked) return [];
      const prs = nodes(linked).map(
        (pr): IssuePr => ({ number: pr.number, url: pr.url, state: prState(pr) }),
      );
      return [[n, prs.sort((a, b) => b.number - a.number)]];
    }),
  );
}

function prState(pr: RawPr): PrState {
  if (pr.state === 'MERGED') return 'merged';
  if (pr.state === 'CLOSED') return 'closed';
  return pr.isDraft ? 'draft' : 'open';
}

/** An issue's facts under one set of names: REST and GraphQL each have their own. */
interface IssueFacts {
  number: number;
  title: string;
  url: string;
  /** `open` or `closed`, in REST's case or GraphQL's. */
  state: string;
  stateReason?: string | null;
  createdAt: string;
  labels: { name: string; color?: string }[];
  author: IssuePerson | null;
  assignees: IssuePerson[];
}

function issueSummary(issue: IssueFacts, pullRequests: IssuePr[] | null): IssueSummary {
  const phase = phaseOf(issue);
  return {
    provider: 'github',
    id: issue.number,
    title: issue.title,
    url: issue.url,
    state: phase === 'active' ? 'Open' : 'Closed',
    phase,
    stateColor: null,
    labels: issue.labels.map(({ name, color }) => ({ name, color: forgeColor(color) })),
    author: issue.author,
    assignees: issue.assignees,
    createdAt: issue.createdAt,
    pullRequests,
  };
}

function phaseOf({ state, stateReason }: IssueFacts): IssuePhase {
  if (state.toLowerCase() === 'open') return 'active';
  const reason = stateReason?.toLowerCase();
  return reason === 'not_planned' || reason === 'duplicate' ? 'dropped' : 'completed';
}

const people = (found: (IssuePerson | null)[]): IssuePerson[] => found.filter((p) => p !== null);

const restPerson = (user: RawRestUser | null): IssuePerson | null =>
  user && { name: user.login, url: user.html_url };

const gqlPerson = (actor: RawGqlActor | null | undefined): IssuePerson | null =>
  actor ? { name: actor.login, url: actor.url } : null;

function githubComment(raw: RawGqlComment): IssueComment {
  return {
    id: raw.id ?? '',
    author: raw.author?.login ?? '',
    createdAt: raw.createdAt ?? '',
    body: withoutHtmlComments(raw.body ?? ''),
  };
}

/** A GraphQL list, whose nodes may be null where the login can't see one. */
interface Connection<T> {
  totalCount?: number;
  nodes?: (T | null)[];
}

const nodes = <T>(list: Connection<T> | undefined): T[] =>
  (list?.nodes ?? []).filter((n) => n !== null);

interface RawRestUser {
  login: string;
  /** The profile's page; REST's `url` is the API's. */
  html_url: string;
}

interface RawRestIssue {
  number: number;
  title: string;
  html_url: string;
  state: string;
  state_reason?: string | null;
  created_at: string;
  labels: { name: string; color: string }[];
  user: RawRestUser | null;
  assignees?: RawRestUser[] | null;
}

interface RawGqlActor {
  login: string;
  url: string;
}

interface RawGqlComment {
  id?: string;
  author?: { login?: string } | null;
  body?: string;
  createdAt?: string;
  isMinimized?: boolean;
}

interface RawGqlIssue {
  number: number;
  title: string;
  url: string;
  state: string;
  stateReason?: string | null;
  createdAt: string;
  body?: string;
  author?: RawGqlActor | null;
  labels?: Connection<{ name: string; color: string }>;
  assignees?: Connection<RawGqlActor>;
  comments?: Connection<RawGqlComment>;
}

interface RawPr {
  number: number;
  url: string;
  state: string;
  isDraft: boolean;
}
