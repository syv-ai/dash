import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import type { GithubIssue } from '@shared/github';
import {
  ISSUE_LIST_LIMIT,
  type IssueComment,
  type IssueDetail,
  type IssueSummary,
} from '@shared/issues';
import type { PullRequest, PullRequestInfo } from '@shared/pr';
import { IpcError } from '@main/utils/errors';
import { withoutHtmlComments } from './markdownScan';
import { githubBranchPrsFrom, mapGithubPrList, githubPrListArgs } from './githubPr';
import {
  actionsJobId,
  annotationsFrom,
  failedChecksFrom,
  failedLogExcerpt,
  failedStepsFrom,
  type FailedCheck,
} from './ciReport';
import {
  fetchHeadInto,
  fetchOriginBranch,
  preparePrBranch,
  runGit,
  type RunGit,
} from '@main/services/git';

const execFileAsync = promisify(execFile);

const TIMEOUT_MS = 15_000;

/** What gh's issue reads ask for (`mapIssue`'s fields). */
const ISSUE_FIELDS = 'number,title,labels,state,body,url,assignees';

/** How many of an issue's comments a detail carries: the newest. */
const COMMENTS_SHOWN = 50;

/** Room for what gh prints of a page of issues or a PR, past execFile's 1 MiB default. */
const GH_MAX_BUFFER = 16 * 1024 * 1024;

/** An issue with its labels, assignees and newest comments, as `getGithubIssueDetail` reads it. */
const ISSUE_DETAIL_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      number title state body url
      labels(first: 100) { nodes { name } }
      assignees(first: 100) { nodes { login } }
      comments(last: ${COMMENTS_SHOWN}) {
        totalCount
        nodes { id author { login } body createdAt isMinimized }
      }
    }
  }
}`;

/** Whether `gh` can act for the person (see `getGithubCliStatus`). */
export type GhCliStatus = 'signed-in' | 'signed-out' | 'missing' | 'unknown';

/** How long a login check answers for its host: the PR poll's period, so a
 *  poll, a fork branch's two lookups and a sweep cost one check between them.
 *  Only a failed read asks it (to say why it failed), so a read that works
 *  after a sign-in is never held back by a signed-out answer kept here. */
const CLI_STATUS_TTL_MS = 30_000;

/** Per host ('' for gh's default), the last login check: joined while in flight, reused within the TTL. */
const cliChecks = new Map<string, { at: number; status: Promise<GhCliStatus> }>();

/** `gh args`' exit as a login: its output ignored (`gh auth token` prints the token). */
function ghLogin(args: string[]): Promise<GhCliStatus> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('gh', args, {
        stdio: 'ignore',
        timeout: TIMEOUT_MS,
        windowsHide: true,
        env: process.env as Record<string, string>,
      });
    } catch {
      // A spawn that throws (bad options, no resources) says nothing about the login.
      resolve('unknown');
      return;
    }
    child.on('error', (err: NodeJS.ErrnoException) =>
      resolve(err.code === 'ENOENT' ? 'missing' : 'unknown'),
    );
    child.on('exit', (code, signal) => {
      if (code === 0) resolve('signed-in');
      else resolve(code !== null && !signal ? 'signed-out' : 'unknown');
    });
  });
}

/**
 * Whether gh has a login for its default host: `getGithubCliStatus`'s answer, so the
 * New-task dialog and the PR offers agree. Asked at boot and when the person
 * says they signed in, so never from the cache, and every host's check is
 * forgotten: the PR listings asked next may be another host's.
 */
export async function checkGithubAvailableAfresh(): Promise<boolean> {
  cliChecks.clear();
  return (await getGithubCliStatus()) === 'signed-in';
}

/**
 * Whether `gh` has a login to act with on `host` (null: gh's default host):
 * `missing` when it isn't on Dash's PATH (ENOENT on every platform),
 * `signed-out` when it exits non-zero, `unknown` when the check itself
 * didn't finish. `gh auth token` reads the stored login (or `GH_TOKEN`)
 * without asking GitHub; `gh auth status` checks the token online and exits
 * 1 offline too, which would tell an offline person to sign in. So a
 * revoked or expired token still reads as signed in (its read stays a
 * failed lookup), and a gh older than 2.17, which has no `auth token`,
 * reads as signed out. One check per host per `CLI_STATUS_TTL_MS`.
 */
export function getGithubCliStatus(host: string | null = null): Promise<GhCliStatus> {
  const key = host ?? '';
  const held = cliChecks.get(key);
  if (held && Date.now() - held.at < CLI_STATUS_TTL_MS) return held.status;
  const status = ghLogin(host ? ['auth', 'token', '--hostname', host] : ['auth', 'token']);
  cliChecks.set(key, { at: Date.now(), status });
  return status;
}

/** How long the repository gh resolves for a checkout answers for it while
 *  its remotes stay as they were (a `gh repo set-default` is one of them). */
const CHECKOUT_REPO_TTL_MS = 5 * 60_000;

/** Per checkout, the repository gh last resolved for it and the remotes it
 *  resolved it from: joined while in flight, reused within the TTL. */
const checkoutRepos = new Map<
  string,
  { at: number; remotes: string; url: Promise<string | null> }
>();

/** A checkout's remotes as its git config holds them: each URL, and gh's
 *  `gh-resolved` default, which is what gh resolves the repository from. */
function checkoutRemotes(cwd: string): Promise<string> {
  return execFileAsync('git', ['config', '--get-regexp', '^remote\\.'], {
    cwd,
    timeout: TIMEOUT_MS,
  }).then(
    ({ stdout }) => stdout,
    () => '',
  );
}

/**
 * The web URL of the repository gh works on in the checkout at `cwd` (its
 * `gh pr` and `gh api {owner}/{repo}` calls): origin's, or in a fork checkout
 * upstream's. Null when gh can't say; one answer per checkout and its
 * remotes per `CHECKOUT_REPO_TTL_MS`.
 */
export async function getGithubCheckoutRepoUrl(cwd: string): Promise<string | null> {
  const remotes = await checkoutRemotes(cwd);
  const held = checkoutRepos.get(cwd);
  if (held && held.remotes === remotes && Date.now() - held.at < CHECKOUT_REPO_TTL_MS) {
    return held.url;
  }
  for (const [k, v] of checkoutRepos) {
    if (Date.now() - v.at >= CHECKOUT_REPO_TTL_MS) checkoutRepos.delete(k);
  }
  const entry = {
    at: Date.now(),
    remotes,
    url: execFileAsync('gh', ['repo', 'view', '--json', 'url', '--jq', '.url'], {
      cwd,
      timeout: TIMEOUT_MS,
      env: process.env as Record<string, string>,
    }).then(
      ({ stdout }) => stdout.trim() || null,
      () => null,
    ),
  };
  checkoutRepos.set(cwd, entry);
  // No answer (gh offline, signed out) isn't kept: the next ask tries again.
  void entry.url.then((url) => {
    if (!url && checkoutRepos.get(cwd) === entry) checkoutRepos.delete(cwd);
  });
  return entry.url;
}

/**
 * `gh api` with `args` for the checkout at `cwd`, on the host of the
 * repository gh resolves there. `gh api` goes to gh's default host whatever
 * the checkout (only `gh pr`, `gh issue` and `gh repo` take the host from
 * it), so an Enterprise repository's calls would reach github.com. Where gh
 * names no repository, its default host.
 */
async function ghApiArgs(cwd: string, args: string[]): Promise<string[]> {
  const repoUrl = await getGithubCheckoutRepoUrl(cwd);
  const host = repoUrl ? URL.parse(repoUrl)?.hostname : undefined;
  return ['api', ...args, ...(host ? ['--hostname', host] : [])];
}

/** A commit author's GitHub profile as GitHub matched it from the email, or null. */
export async function getGithubCommitAuthorUrl(cwd: string, sha: string): Promise<string | null> {
  const { stdout } = await execFileAsync(
    'gh',
    await ghApiArgs(cwd, [`repos/{owner}/{repo}/commits/${sha}`, '--jq', '.author.html_url // ""']),
    { cwd, timeout: TIMEOUT_MS, env: process.env as Record<string, string> },
  );
  const url = stdout.trim();
  return url.startsWith('https://') ? url : null;
}

/** What a GraphQL call answers: its `data`, unchecked. */
export type GqlData = Record<string, unknown>;

/** Runs a GraphQL call through `gh` in `cwd` and returns its `data`. Strings go
 *  as raw fields (`-f`); numbers, booleans and the `{owner}` / `{repo}`
 *  placeholders as typed ones (`-F`), which gh fills from the checkout's repo. */
export type Gql = (
  cwd: string,
  query: string,
  vars: Record<string, string | number | boolean>,
) => Promise<GqlData>;

/** Runs `gh` in `cwd` and returns its parsed JSON output; a failure throws with gh's message. */
async function gh(cwd: string, args: string[]): Promise<unknown> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync('gh', args, {
      cwd,
      timeout: TIMEOUT_MS,
      env: process.env as Record<string, string>,
      maxBuffer: GH_MAX_BUFFER,
    }));
  } catch (err) {
    const e = err as {
      code?: unknown;
      killed?: unknown;
      stderr?: string;
      stdout?: string;
      message?: string;
    };
    const message = [e.stderr, e.stdout, e.message].filter(Boolean).join('\n').trim();
    // The exit status, stderr and a kill at the timeout stay, for `githubCliFailure` to tell gh's
    // refusal; stdout for a GraphQL answer gh printed beside its errors.
    throw Object.assign(new Error(message), {
      code: e.code,
      killed: e.killed,
      stderr: e.stderr,
      stdout: e.stdout,
    });
  }
  return JSON.parse(stdout) as unknown;
}

export const ghGql: Gql = async (cwd, query, vars) => {
  const args = ['graphql', '-f', `query=${query}`];
  for (const [k, v] of Object.entries(vars)) {
    const typed = typeof v !== 'string' || /^\{(owner|repo)\}$/.test(v);
    args.push(typed ? '-F' : '-f', `${k}=${v}`);
  }
  return ((await gh(cwd, await ghApiArgs(cwd, args))) as { data?: GqlData } | null)?.data ?? {};
};

/** Runs a REST call through `gh api` in `cwd` and returns its parsed body. gh
 *  fills `{owner}` / `{repo}` in the path from the checkout's repo; `fields`
 *  go as raw strings (`-f`). */
export type Rest = (
  cwd: string,
  method: 'POST',
  path: string,
  fields: Record<string, string>,
) => Promise<unknown>;

export const ghRest: Rest = async (cwd, method, path, fields) =>
  gh(
    cwd,
    await ghApiArgs(cwd, [
      '-X',
      method,
      path,
      ...Object.entries(fields).flatMap(([k, v]) => ['-f', `${k}=${v}`]),
    ]),
  );

export async function searchGithubIssues(cwd: string, query: string): Promise<GithubIssue[]> {
  const args = ['issue', 'list'];
  if (query.trim()) {
    args.push('--search', query);
  }
  args.push('--json', ISSUE_FIELDS, '--limit', String(ISSUE_LIST_LIMIT));

  const { stdout } = await execFileAsync('gh', args, {
    cwd,
    timeout: TIMEOUT_MS,
    env: process.env as Record<string, string>,
    maxBuffer: GH_MAX_BUFFER,
  });

  const raw = JSON.parse(stdout);
  return raw.map(mapIssue);
}

export async function getGithubIssue(cwd: string, number: number): Promise<GithubIssue> {
  const { stdout } = await execFileAsync(
    'gh',
    ['issue', 'view', String(number), '--json', ISSUE_FIELDS],
    { cwd, timeout: TIMEOUT_MS, env: process.env as Record<string, string> },
  );

  return mapIssue(JSON.parse(stdout));
}

/** An issue as a list shows it. */
export function githubIssueSummary(issue: GithubIssue): IssueSummary {
  const state = issue.state.toLowerCase();
  return {
    provider: 'github',
    id: issue.number,
    title: issue.title,
    url: issue.url,
    open: state === 'open',
    state: state.charAt(0).toUpperCase() + state.slice(1),
    labels: issue.labels,
    assignees: issue.assignees ?? [],
  };
}

/** An issue with its body and newest comments, oldest first, minimized ones left out. */
export async function getGithubIssueDetail(cwd: string, number: number): Promise<IssueDetail> {
  // GraphQL, not `gh issue view --json comments`, which pages in every comment
  // of a long thread, past any buffer.
  const data = await ghGql(cwd, ISSUE_DETAIL_QUERY, { owner: '{owner}', repo: '{repo}', number });
  const raw = (data.repository as { issue?: RawGqlIssue | null } | null | undefined)?.issue;
  if (!raw) throw new IpcError(`Issue #${number} not found`, 'NOT_FOUND');
  const issue = mapIssue({
    ...raw,
    labels: (raw.labels?.nodes ?? []).filter(Boolean),
    assignees: (raw.assignees?.nodes ?? []).filter(Boolean),
  });
  const page = (raw.comments?.nodes ?? []).filter((c): c is RawGqlComment => !!c);
  return {
    ...githubIssueSummary(issue),
    body: issue.body ?? '',
    sections: [],
    comments: page.filter((c) => !c.isMinimized).map(githubComment),
    earlierComments: Math.max(0, (raw.comments?.totalCount ?? page.length) - page.length),
  };
}

interface RawGqlComment {
  id?: string;
  author?: { login?: string } | null;
  body?: string;
  createdAt?: string;
  isMinimized?: boolean;
}

interface RawGqlIssue extends Record<string, unknown> {
  labels?: { nodes?: ({ name?: string } | null)[] };
  assignees?: { nodes?: ({ login?: string } | null)[] };
  comments?: { totalCount?: number; nodes?: (RawGqlComment | null)[] };
}

function githubComment(raw: RawGqlComment): IssueComment {
  return {
    id: raw.id ?? '',
    author: raw.author?.login ?? '',
    createdAt: raw.createdAt ?? '',
    body: withoutHtmlComments(raw.body ?? ''),
  };
}

/** Every PR from `branch`, in any state, with CI status on open ones. */
export async function getGithubPullRequestsFrom(
  cwd: string,
  branch: string,
): Promise<PullRequestInfo[]> {
  const { stdout } = await execFileAsync(
    'gh',
    [
      'pr',
      'list',
      '--head',
      branch,
      '--state',
      'all',
      '--json',
      'number,title,url,state,headRefOid,statusCheckRollup',
      '--limit',
      '10',
    ],
    { cwd, timeout: TIMEOUT_MS, env: process.env as Record<string, string> },
  );
  return githubBranchPrsFrom(JSON.parse(stdout));
}

/** A PR's failed checks; for Actions jobs the failed steps, annotations and the
 *  log up to the failure. A detail that can't be fetched becomes a notice. */
export async function getGithubFailedChecks(cwd: string, prNumber: number): Promise<FailedCheck[]> {
  const opts = { cwd, timeout: TIMEOUT_MS, env: process.env as Record<string, string> };
  const { stdout } = await execFileAsync(
    'gh',
    ['pr', 'checks', String(prNumber), '--json', 'name,state,bucket,link,workflow,description'],
    opts,
  );
  const checks = failedChecksFrom(JSON.parse(stdout));
  const api = (path: string) => ghApiArgs(cwd, [path]);
  return Promise.all(
    checks.map(async (check): Promise<FailedCheck> => {
      const jobId = actionsJobId(check.link);
      if (!jobId) return { ...check, notice: 'Not a GitHub Actions job; see the link.' };
      const [job, annotations, log] = await Promise.allSettled([
        api(`repos/{owner}/{repo}/actions/jobs/${jobId}`).then((a) => execFileAsync('gh', a, opts)),
        api(`repos/{owner}/{repo}/check-runs/${jobId}/annotations`).then((a) =>
          execFileAsync('gh', a, opts),
        ),
        execFileAsync('gh', ['run', 'view', '--job', jobId, '--log'], {
          ...opts,
          maxBuffer: 64 * 1024 * 1024,
        }),
      ]);
      const json = (r: PromiseSettledResult<{ stdout: string }>): unknown => {
        try {
          return r.status === 'fulfilled' ? JSON.parse(r.value.stdout) : null;
        } catch {
          return null;
        }
      };
      return {
        ...check,
        failedSteps: failedStepsFrom(json(job)),
        annotations: annotationsFrom(json(annotations)),
        log: log.status === 'fulfilled' ? failedLogExcerpt(log.value.stdout) : undefined,
        notice:
          log.status === 'rejected'
            ? 'The job log could not be fetched (it may have expired); open the link.'
            : undefined,
      };
    }),
  );
}

/** Open PRs for the repo at `cwd`, newest first (gh's default order). */
export async function listGithubPullRequests(cwd: string): Promise<PullRequest[]> {
  const { stdout } = await execFileAsync('gh', githubPrListArgs(), {
    cwd,
    timeout: TIMEOUT_MS,
    env: process.env as Record<string, string>,
  });
  return mapGithubPrList(JSON.parse(stdout));
}

/** Where PR `prNumber`'s head is, as gh tells it: its branch, and whether that's in a fork. */
export async function getGithubPullRequestHead(
  cwd: string,
  prNumber: number,
): Promise<{ headRefName: string; fromFork: boolean }> {
  const { stdout } = await execFileAsync(
    'gh',
    ['pr', 'view', String(prNumber), '--json', 'headRefName,isCrossRepository'],
    { cwd, timeout: TIMEOUT_MS, env: process.env as Record<string, string> },
  );
  const pr = JSON.parse(stdout) as { headRefName?: string; isCrossRepository?: boolean };
  if (!pr.headRefName) throw new Error(`gh names no head branch for PR #${prNumber}`);
  return { headRefName: pr.headRefName, fromFork: pr.isCrossRepository === true };
}

/** Put PR `pr`'s head on its task branch and answer its name: a same-repo PR's
 *  from origin's branch, tracking it; a fork's from `refs/pull/<n>/head`, with no upstream. */
export function fetchGithubPullRequestBranch(
  cwd: string,
  pr: { number: number; headRefName: string; fromFork: boolean },
  run: RunGit = runGit,
): Promise<string> {
  return preparePrBranch(pr, {
    origin: (branch) => fetchOriginBranch(cwd, branch, run),
    fork: (branch) =>
      fetchHeadInto(cwd, 'origin', `refs/pull/${pr.number}/head:refs/heads/${branch}`, branch, run),
  });
}

/** `created`: Dash made the branch for the task; false for an existing branch. */
export async function postGithubBranchComment(
  cwd: string,
  issueNumber: number,
  branch: string,
  created = true,
): Promise<void> {
  const intro = created
    ? 'A task branch has been created for this issue:'
    : 'A task is working on this issue on an existing branch:';
  const body = `${intro}\n\n\`\`\`\n${branch}\n\`\`\``;
  await execFileAsync('gh', ['issue', 'comment', String(issueNumber), '--body', body], {
    cwd,
    timeout: TIMEOUT_MS,
    env: process.env as Record<string, string>,
  });
}

/** The ids `createLinkedBranch` takes: the repository's and its issue's. */
const LINK_IDS_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { id issue(number: $number) { id } }
}`;

const CREATE_LINKED_BRANCH = `mutation($repoId: ID!, $issueId: ID!, $oid: GitObjectID!, $branch: String!) {
  createLinkedBranch(input: { repositoryId: $repoId, issueId: $issueId, oid: $oid, name: $branch }) {
    linkedBranch { id }
  }
}`;

/** Link a branch to an issue's "Development" section (GraphQL
 *  createLinkedBranch, which creates the branch on the remote, so it must run
 *  before the branch is pushed), in the repository gh resolves for the
 *  checkout, on its host. Answers the issue URL. */
export async function linkGithubBranch(
  cwd: string,
  issueNumber: number,
  branch: string,
): Promise<string> {
  const repoUrl = await getGithubCheckoutRepoUrl(cwd);
  if (!repoUrl) throw new Error('gh names no repository for this checkout');
  const ids = await ghGql(cwd, LINK_IDS_QUERY, {
    owner: '{owner}',
    repo: '{repo}',
    number: issueNumber,
  });
  const repository = ids.repository as { id?: string; issue?: { id?: string } | null } | null;
  const repoId = repository?.id;
  const issueId = repository?.issue?.id;
  if (!repoId || !issueId) {
    throw new Error('Could not resolve repository or issue ID');
  }

  const { stdout: oid } = await execFileAsync('git', ['rev-parse', branch], {
    cwd,
    timeout: TIMEOUT_MS,
  });
  await ghGql(cwd, CREATE_LINKED_BRANCH, { repoId, issueId, oid: oid.trim(), branch });
  return `${repoUrl}/issues/${issueNumber}`;
}

function mapIssue(raw: Record<string, unknown>): GithubIssue {
  const labels = Array.isArray(raw.labels)
    ? raw.labels.map((l: Record<string, unknown>) => (typeof l === 'string' ? l : l.name) as string)
    : [];
  const assignees = Array.isArray(raw.assignees)
    ? raw.assignees.map(
        (a: Record<string, unknown>) => (typeof a === 'string' ? a : a.login) as string,
      )
    : [];

  return {
    number: raw.number as number,
    title: raw.title as string,
    labels,
    state: raw.state as string,
    body: withoutHtmlComments((raw.body as string | undefined) ?? ''),
    url: raw.url as string,
    assignees,
  };
}
