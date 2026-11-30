import {
  ensureCommits,
  fetchHeadInto,
  MissingCommitError,
  RemoteError,
  remoteFailure,
  runGit,
  type RunGit,
} from '@main/services/git';

/** Where a fork PR's head lives (`GET …/pullRequests/{id}`). */
export interface AdoForkHead {
  /** The fork's clone URL, in origin's scheme (ssh or https) where ADO gives it; null when it gives neither. */
  url: string | null;
  /** The source branch's full ref in the fork (`refs/heads/…`). */
  ref: string;
  /** `lastMergeSourceCommit`: the head when ADO last merged the PR; null before its first merge. */
  sha: string | null;
}

interface RawForkPr {
  sourceRefName?: string;
  forkSource?: {
    name?: string;
    repository?: { remoteUrl?: string; sshUrl?: string } | null;
  } | null;
  lastMergeSourceCommit?: { commitId?: string } | null;
}

const SSH_REMOTE = /^(ssh:\/\/|[\w.-]+@[\w.-]+:)/;
/** A clone URL git may be handed: https or ssh only, so no `ext::` transport or `-option` gets in. */
const SAFE_URL = /^(https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/;

/** The fork a PR's head is in; null for a same-repo PR. The URL follows origin's
 *  scheme, so git reaches the fork with origin's credentials: no PAT is handed to git. */
export function adoForkHead(raw: unknown, originUrl: string | null): AdoForkHead | null {
  const pr = (raw ?? {}) as RawForkPr;
  if (!pr.forkSource) return null;
  const ref = pr.sourceRefName || pr.forkSource.name || '';
  if (!ref.startsWith('refs/heads/')) return null;
  const { remoteUrl, sshUrl } = pr.forkSource.repository ?? {};
  const ordered =
    originUrl && SSH_REMOTE.test(originUrl) ? [sshUrl, remoteUrl] : [remoteUrl, sshUrl];
  return {
    url: ordered.find((u): u is string => !!u && SAFE_URL.test(u)) ?? null,
    ref,
    sha: pr.lastMergeSourceCommit?.commitId || null,
  };
}

/**
 * Put fork PR `number`'s head on local branch `branch` with no upstream, so a
 * push from the task fails rather than landing on origin. From the fork by URL
 * first (no remote added); failing that (no URL or access), from origin by sha,
 * else through `refs/pull/<id>/merge`, whose second parent it is (Azure Repos
 * keeps no head ref there).
 */
export async function fetchAdoForkHead(
  cwd: string,
  number: number,
  head: AdoForkHead,
  branch: string,
  run: RunGit = runGit,
): Promise<void> {
  const target = `refs/heads/${branch}`;
  let forkError: unknown = null;
  if (head.url) {
    try {
      await fetchHeadInto(cwd, head.url, `${head.ref}:${target}`, branch, run);
      return;
    } catch (err) {
      forkError = err;
    }
  }
  const fork = remoteFailure(forkError);
  if (!head.sha) {
    throw new RemoteError(
      `Could not fetch PR ${number}'s source branch from its fork${inParens(fork?.message)}, and Azure DevOps names no head commit to fetch from origin`,
      fork,
      forkError ?? undefined,
    );
  }
  try {
    await ensureCommits(cwd, [head.sha], run, [`refs/pull/${number}/merge`]);
  } catch (err) {
    if (!(err instanceof MissingCommitError)) throw err;
    throw new RemoteError(
      `Could not fetch PR ${number}'s head ${head.sha.slice(0, 8)} from its fork${inParens(fork?.message)} or from origin (${err.failure?.message ?? "it isn't there"})`,
      // The failure carried, for its link: origin's, else the fork's.
      err.failure ?? fork,
      forkError ?? undefined,
    );
  }
  await fetchHeadInto(cwd, '.', `${head.sha}:${target}`, branch, run);
}

const inParens = (reason: string | undefined) => (reason ? ` (${reason})` : '');

/** A fork PR's head branch on the fork's page (`?version=GB<branch>`); null for a
 *  same-repo PR or a fork without an https URL. User info in the URL is dropped. */
export function adoForkBranchUrl(pr: RawForkPr): string | null {
  if (!pr.forkSource) return null;
  const remote = pr.forkSource.repository?.remoteUrl ?? '';
  const branch = (pr.sourceRefName || pr.forkSource.name || '').replace(/^refs\/heads\//, '');
  let url: URL;
  try {
    url = new URL(remote);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !branch) return null;
  url.username = '';
  url.password = '';
  url.search = `version=GB${encodeURIComponent(branch)}`;
  return url.toString();
}
