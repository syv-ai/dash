import type { GitStatus } from './git';
import type { PrProvider, PrRef } from './pr';

/** Dash's own repository: its source, releases, issues and docs. */
export const DASH_REPO_URL = 'https://github.com/syv-ai/dash';

/**
 * Parse ADO org URL, project name, and (when present) repo name from a git remote.
 * Returns null for non-ADO remotes.
 *
 * Real-world ADO remotes vary more than a rigid regex tolerates: HTTPS clone URLs
 * carry an `org@` userinfo prefix (`https://org@dev.azure.com/org/proj/_git/repo`,
 * the default from ADO's "Clone" dialog), and remotes can have a trailing slash or
 * `.git` suffix. The old end-anchored regexes rejected all of these and fell back
 * to a repo-less parse — enough for project-scoped work-item search to work, but
 * the PR badge and "From PR" list both need `repository`, so they silently failed.
 * Parse via the URL API (which discards userinfo) so those variants resolve.
 */
export function parseAdoRemote(
  remote: string,
): { organizationUrl: string; project: string; repository?: string } | null {
  const trimmed = bareRemote(remote);

  // SSH form: git@ssh.dev.azure.com:v3/{org}/{project}[/{repo}] — not a URL.
  const ssh = trimmed.match(/^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/);
  if (ssh) {
    return {
      organizationUrl: `https://dev.azure.com/${ssh[1]}`,
      project: decodeURIComponent(ssh[2]!),
      repository: ssh[3] ? decodeURIComponent(ssh[3]) : undefined,
    };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // URL() parses (and drops) any `user@` userinfo into url.username, so an
  // `org@dev.azure.com` host resolves to the bare hostname here.
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean).map(safeDecode);

  // dev.azure.com/{org}/{project}[/_git/{repo}]
  if (host === 'dev.azure.com') {
    const [org, project, gitMarker, repo] = segments;
    if (!org || !project) return null;
    return {
      organizationUrl: `https://dev.azure.com/${org}`,
      project,
      repository: gitMarker === '_git' && repo ? repo : undefined,
    };
  }

  // {org}.visualstudio.com/{project}[/_git/{repo}] — org is the subdomain.
  const vs = host.match(/^([^.]+)\.visualstudio\.com$/);
  if (vs) {
    const [project, gitMarker, repo] = segments;
    if (!project) return null;
    return {
      organizationUrl: `https://dev.azure.com/${vs[1]}`,
      project,
      repository: gitMarker === '_git' && repo ? repo : undefined,
    };
  }

  return null;
}

/**
 * An Azure DevOps organization URL as one organization: origin and path,
 * lowercase, no trailing slash; null when it isn't an https URL.
 */
export function adoOrganizationKey(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return null;
  }
}

/** decodeURIComponent that returns the input unchanged on malformed escapes. */
/**
 * The ADO project name as ADO knows it (spaces, not `%20`). Configs saved before
 * parseAdoRemote decoded its segments hold the encoded form (`AI%20og%20DT`),
 * which the service then encoded again into a path ADO answers with a bare 404.
 */
export function normalizeAdoProject(project: string): string {
  return safeDecode(project.trim());
}

/** A remote without surrounding space, trailing slashes or `.git`. A loop,
 *  not `/\/+$/`, which a long run of slashes not at the end makes quadratic. */
function bareRemote(remote: string): string {
  let s = remote.trim();
  let end = s.length;
  while (end > 0 && s[end - 1] === '/') end--;
  s = s.slice(0, end);
  return s.endsWith('.git') ? s.slice(0, -4) : s;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Where a repository lives on the web: its forge and its home page. */
export interface ForgeRepo {
  kind: 'github' | 'gitlab' | 'ado';
  /** The repository's page, no trailing slash: `https://github.com/o/r`. */
  webUrl: string;
}

/**
 * The forge repository a git remote points at, or null for a host Dash
 * doesn't know. Takes scp-style SSH (`git@host:o/r.git`), `ssh://` and
 * HTTPS remotes (with or without userinfo, `.git` or a trailing slash).
 * GitLab is gitlab.com or any host named `gitlab.*` (self-managed).
 */
export function parseForgeRepo(remote: string | null): ForgeRepo | null {
  if (!remote) return null;
  const ado = parseAdoRemote(remote);
  if (ado) {
    if (!ado.repository) return null;
    const enc = encodeURIComponent;
    return {
      kind: 'ado',
      webUrl: `${ado.organizationUrl}/${enc(ado.project)}/_git/${enc(ado.repository)}`,
    };
  }
  const github = githubRepo(remote);
  if (github?.host === 'github.com') {
    return { kind: 'github', webUrl: `https://github.com/${github.slug}` };
  }
  const loc = remoteLocation(remote);
  if (!loc) return null;
  const host = loc.host.toLowerCase();
  if (host === 'gitlab.com' || host.startsWith('gitlab.')) {
    return { kind: 'gitlab', webUrl: `https://${host}/${loc.path}` };
  }
  return null;
}

/** A remote's host and repository path (`owner/repo`, no `.git`), and
 *  whether git reaches it over SSH (scp-like or `ssh://`), where the host may
 *  be an alias from the SSH config rather than a real name. */
function remoteLocation(remote: string): { host: string; path: string; ssh: boolean } | null {
  const trimmed = bareRemote(remote);
  const scp = trimmed.match(/^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/);
  if (scp) return { host: scp[1]!, path: scp[2]!.replace(/^\/+/, ''), ssh: true };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return null;
  const path = url.pathname.replace(/^\/+/, '');
  return path ? { host: url.hostname, path, ssh: url.protocol === 'ssh:' } : null;
}

/**
 * The host to ask the GitHub CLI about for a GitHub remote (`gh auth token
 * --hostname`), or null for gh's default host. `github.com` and its
 * subdomains (`www.`, `ssh.`) are `github.com`, as gh normalises them. An
 * HTTP(S) or `git://` remote names its real host. Any other SSH host may be
 * an alias in the SSH config (`github-work`, `github.com-work`), which gh
 * resolves but Dash can't without reading that config, so it goes to gh's
 * default host: without `--hostname`, `gh auth token` exits non-zero only
 * when gh has no login at all, so this can miss an offer, never show a
 * false one.
 */
export function githubCliHost(remote: string | null): string | null {
  const loc = remote ? remoteLocation(remote) : null;
  return loc ? cliHost(loc) : null;
}

function cliHost(loc: { host: string; ssh: boolean }): string | null {
  const host = loc.host.toLowerCase();
  if (host === 'github.com' || host.endsWith('.github.com')) return 'github.com';
  return loc.ssh ? null : host;
}

const same = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** A GitHub repository: its `owner/repo`, and the host its pages are on,
 *  null for an SSH host that may be an alias (see `githubCliHost`). */
interface GithubRepo {
  host: string | null;
  slug: string;
}

/**
 * The GitHub repository a remote points at, on github.com or an Enterprise
 * host, or null for a remote that isn't GitHub's (see `providerForRemote`)
 * or names no `owner/repo`.
 */
function githubRepo(remote: string | null): GithubRepo | null {
  if (providerForRemote(remote) !== 'github') return null;
  const loc = remoteLocation(remote!);
  const [owner, name, ...rest] = loc?.path.split('/') ?? [];
  if (!loc || !owner || !name || rest.length) return null;
  return { host: cliHost(loc), slug: `${owner}/${name}` };
}

/** The page of the github.com repository a remote points at; null for any
 *  other host, whose being GitHub only gh can confirm (an Enterprise host,
 *  or a Gitea, cgit or plain git server Dash can't tell apart). */
export function githubRepoUrl(remote: string | null): string | null {
  const repo = parseForgeRepo(remote);
  return repo?.kind === 'github' ? repo.webUrl : null;
}

/** A GitHub web page: its repository, and the path under it (`pull/12/files`). */
interface GithubPage {
  host: string;
  slug: string;
  rest: string;
}

function githubPage(url: string): GithubPage | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const [, owner, name, ...rest] = u.pathname.split('/');
  if (!owner || !name) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  return { host, slug: `${owner}/${name}`, rest: rest.join('/') };
}

/**
 * Whether a web page is of the GitHub repository `remote` points at: its
 * `owner/repo` without case, as GitHub compares them, and its host unless
 * the remote's is an SSH alias, which names none to compare.
 */
function isGithubRepoOf(page: GithubPage, remote: string): boolean {
  const own = githubRepo(remote);
  return !!own && same(own.slug, page.slug) && (!own.host || own.host === page.host);
}

/** A GitHub issue's web URL (`https://<host>/<owner>/<repo>/issues/<n>`,
 *  a comment's anchor or a query after it too), on any host; null for any
 *  other URL. */
export function githubIssueRef(url: string): { host: string; slug: string; number: number } | null {
  const page = githubPage(url);
  const m = page?.rest.match(/^issues\/([1-9]\d*)\/?$/);
  return page && m ? { host: page.host, slug: page.slug, number: Number(m[1]) } : null;
}

/** Whether an issue (`githubIssueRef`) is of the repository whose web page
 *  is `repoUrl`: its host, and its `owner/repo` without case. */
export function isGithubIssueOf(issue: { host: string; slug: string }, repoUrl: string): boolean {
  const repo = githubPage(repoUrl);
  return !!repo && repo.host === issue.host && same(repo.slug, issue.slug);
}

/** A branch name in a URL path: each segment encoded, its slashes kept. */
function encodeRefPath(ref: string): string {
  return ref.split('/').map(encodeURIComponent).join('/');
}

/** A branch's page on its forge. */
export function forgeBranchUrl(repo: ForgeRepo, branch: string): string {
  switch (repo.kind) {
    case 'github':
      return `${repo.webUrl}/tree/${encodeRefPath(branch)}`;
    case 'gitlab':
      return `${repo.webUrl}/-/tree/${encodeRefPath(branch)}`;
    case 'ado':
      return `${repo.webUrl}?version=GB${encodeURIComponent(branch)}`;
  }
}

/** A commit's page on its forge. */
export function forgeCommitUrl(repo: ForgeRepo, sha: string): string {
  return repo.kind === 'gitlab' ? `${repo.webUrl}/-/commit/${sha}` : `${repo.webUrl}/commit/${sha}`;
}

/** A GitHub login's profile page, for a GitHub remote; null elsewhere (ADO
 *  and GitLab name people by display name or need an API lookup). */
export function githubProfileUrl(remote: string | null, login: string): string | null {
  return parseForgeRepo(remote)?.kind === 'github' && login
    ? `https://github.com/${encodeURIComponent(login)}`
    : null;
}

/** Convert a git remote URL + branch name to a branch URL on the hosting provider */
export function branchUrl(remote: string, branch: string): string | null {
  const repo = parseForgeRepo(remote);
  return repo ? forgeBranchUrl(repo, branch) : null;
}

/**
 * The page of the branch a checkout tracks, on the forge `remote` (the
 * project's, which is origin's) points at: null without an upstream, or for
 * one on another remote, whose URL Dash doesn't know.
 */
export function upstreamBranchUrl(
  status: Pick<GitStatus, 'hasUpstream' | 'upstream'> | null | undefined,
  remote: string | null,
): string | null {
  const upstream = status?.hasUpstream ? status.upstream : null;
  if (!remote || upstream?.remote !== 'origin') return null;
  return branchUrl(remote, upstream.branch);
}

/** Check if a git remote URL points to an ADO repository */
export function isAdoRemote(remote: string | null): boolean {
  if (!remote) return false;
  return parseAdoRemote(remote) !== null;
}

/** Hosts of forges Dash has no PR provider for: GitLab (gitlab.com or a
 *  self-managed `gitlab.*`), Bitbucket, Codeberg and SourceHut. */
const UNSUPPORTED_FORGE_HOST = /^(gitlab\.|bitbucket\.org$|codeberg\.org$|git\.sr\.ht$)/;

/**
 * Where a remote's PRs live: ADO for an Azure DevOps remote, null without a
 * remote or on a forge Dash has no provider for (GitLab, Bitbucket, …), else
 * GitHub. A host Dash can't place stays GitHub: `gh` resolves GitHub
 * Enterprise hosts and SSH host aliases (`git@github-work:o/r`) itself.
 */
export function providerForRemote(remote: string | null): PrProvider | null {
  if (!remote) return null;
  if (isAdoRemote(remote)) return 'ado';
  const host = remoteLocation(remote)?.host.toLowerCase();
  return host && UNSUPPORTED_FORGE_HOST.test(host) ? null : 'github';
}

/**
 * Whether `repo` is the Azure DevOps repository `remote` points at: its
 * organization, project and name, each compared without case as ADO does.
 * An organization `repo` doesn't name (az's answer names its project by id,
 * so only its name places it) isn't compared.
 */
export function isAdoRepoOf(
  repo: { organizationUrl?: string; project?: string; repository?: string },
  remote: string,
): boolean {
  const own = parseAdoRemote(remote);
  return (
    !!own &&
    same(repo.project, own.project) &&
    same(repo.repository, own.repository) &&
    (repo.organizationUrl === undefined || same(repo.organizationUrl, own.organizationUrl))
  );
}

/**
 * The PR a web URL names, when it is a PR of the repository `remote` points
 * at; null for any other URL or repository. GitHub's
 * `https://<host>/<owner>/<repo>/pull/<n>` (a tab after it, `/files`, too)
 * matches on its path, and on its host unless the remote's is an SSH alias
 * (see `githubCliHost`), which names no host to compare; Azure DevOps'
 * `…/<project>/_git/<repo>/pullrequest/<n>` on its organization, project and
 * repository.
 */
export function prOfRemote(url: string, remote: string | null): PrRef | null {
  const provider = providerForRemote(remote);
  if (!remote || !provider) return null;
  if (provider === 'ado') return adoPrOfRemote(url, remote);
  const page = githubPage(url);
  const m = page?.rest.match(/^pull\/([1-9]\d*)(?:\/|$)/);
  return page && m && isGithubRepoOf(page, remote) ? { provider, number: Number(m[1]) } : null;
}

function adoPrOfRemote(url: string, remote: string): PrRef | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const m = u.pathname.match(/^(.+\/_git\/[^/]+)\/pullrequest\/([1-9]\d*)(?:\/|$)/i);
  const pr = m ? parseAdoRemote(`${u.origin}${m[1]}`) : null;
  return pr && isAdoRepoOf(pr, remote) ? { provider: 'ado', number: Number(m![2]) } : null;
}

/**
 * The PR a web URL names when it is of the repository a checkout's PRs are
 * on. On GitHub that is the one gh resolves for the checkout (`ghRepoUrl`),
 * which in a fork checkout is upstream, not origin: gh opens its PRs there
 * and Dash reads them from there, so origin's own PR of the same number
 * would show as another PR. Origin (`remote`) answers only where gh can't
 * say, and on Azure DevOps.
 */
export async function prOfCheckout(
  url: string,
  remote: string | null,
  ghRepoUrl: () => Promise<string | null>,
): Promise<PrRef | null> {
  if (providerForRemote(remote) !== 'github') return prOfRemote(url, remote);
  return prOfRemote(url, (await ghRepoUrl()) ?? remote);
}

/** Get the display URL for a linked item */
export function linkedItemUrl(
  item: { provider: 'github' | 'ado'; id: number; url: string },
  remote: string | null,
): string | null {
  if (item.url) return item.url;
  const repo = item.provider === 'github' ? githubRepoUrl(remote) : null;
  return repo ? `${repo}/issues/${item.id}` : null;
}
