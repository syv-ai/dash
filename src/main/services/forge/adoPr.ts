import { trimEnd } from '@shared/trimChars';
import type { PullRequest, PullRequestState, RelevantPr } from '@shared/pr';
import type { PrListFilter } from './prList';

/** Raw entry from the ADO `git/pullrequests` REST `value[]`. */
interface RawAdoPr {
  pullRequestId?: number;
  title?: string;
  sourceRefName?: string; // refs/heads/<branch> — the "from" branch
  targetRefName?: string; // refs/heads/<branch> — the "against" branch
  status?: string; // active | completed | abandoned
  createdBy?: { displayName?: string } | null;
  /** Set when the source branch is in a fork. */
  forkSource?: { name?: string } | null;
  isDraft?: boolean;
  lastMergeSourceCommit?: { commitId?: string } | null;
}

interface AdoPrContext {
  organizationUrl: string;
  project: string;
  repository: string;
}

/** Strip the `refs/heads/` prefix ADO uses on branch refs. */
export function adoSourceBranchName(sourceRefName: string): string {
  return sourceRefName.replace(/^refs\/heads\//, '');
}

/** ADO's PR status as a PR's state; a draft is open. */
function adoPrState(status: string | undefined): PullRequestState {
  if (status === 'completed') return 'merged';
  return status === 'abandoned' ? 'closed' : 'open';
}

export function mapAdoPrList(raw: unknown, ctx: AdoPrContext): PullRequest[] {
  if (!Array.isArray(raw)) return [];
  const baseUrl = trimEnd(ctx.organizationUrl, '/');
  return raw.map((entry) => {
    const r = entry as RawAdoPr;
    const id = r.pullRequestId ?? 0;
    return {
      number: id,
      title: r.title ?? '',
      url: `${baseUrl}/${ctx.project}/_git/${ctx.repository}/pullrequest/${id}`,
      state: adoPrState(r.status),
      author: r.createdBy?.displayName ?? '',
      headRefName: r.sourceRefName ? adoSourceBranchName(r.sourceRefName) : '',
      baseRefName: r.targetRefName ? adoSourceBranchName(r.targetRefName) : '',
      provider: 'ado' as const,
      fromFork: !!r.forkSource,
    };
  });
}

/**
 * The relevant-PR rows of the same listing. ADO's list carries a draft flag
 * but no update time, line counts, threads, checks or work items, nor who you
 * are: they're null here, and the ADO forge fills them in (the viewer on
 * every row, the rest for the newest; `list` in `prReview/ado.ts`).
 */
export function mapAdoRelevantPrs(raw: unknown, ctx: AdoPrContext): RelevantPr[] {
  const entries = Array.isArray(raw) ? (raw as RawAdoPr[]) : [];
  return mapAdoPrList(entries, ctx).map((pr, i) => ({
    ...pr,
    draft: entries[i]?.isDraft === true,
    updatedAt: null,
    additions: null,
    deletions: null,
    threads: null,
    ci: null,
    viewer: null,
    issues: null,
    verdict: null,
    headUrl: null,
    commits: null,
    headSha: entries[i]?.lastMergeSourceCommit?.commitId ?? null,
  }));
}

/** The `git/pullrequests` query for the active PRs, narrowed by `filter`. */
export function adoPrListQuery(filter: PrListFilter = {}): string {
  const ref = (name: string) => encodeURIComponent(`refs/heads/${name}`);
  return [
    'searchCriteria.status=active',
    ...(filter.head ? [`searchCriteria.sourceRefName=${ref(filter.head)}`] : []),
    ...(filter.base ? [`searchCriteria.targetRefName=${ref(filter.base)}`] : []),
    '$top=50',
  ].join('&');
}
