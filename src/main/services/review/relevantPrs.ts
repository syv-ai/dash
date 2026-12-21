import type { PrListFilter } from '@main/services/forge';
import type { RelevantPr, RelevantPrs } from '@shared/pr';
import { linkedRelevantPrs, type LinkedPrReads } from './linkedPrs';
import type { TaskPrLink } from './taskPrsRepo';

const newestFirst = (a: RelevantPr, b: RelevantPr) => b.number - a.number;

/** A branch's own relevant PRs: `RelevantPrs` but for the task's links. */
type BranchRelevantPrs = Omit<RelevantPrs, 'linked'>;

/**
 * The open PRs a branch can review (spec Revision 3): `from` it (its head)
 * and `into` it (its base), newest first. The forge already filtered by
 * branch name; this keeps exact, open matches only. A head filter matches a
 * fork's same-named branch too, which isn't this branch: such a PR is never
 * `from` it, though one into it still is.
 */
export function groupRelevantPrs(
  branch: string,
  from: readonly RelevantPr[],
  into: readonly RelevantPr[],
): BranchRelevantPrs {
  const open = (prs: readonly RelevantPr[], ref: (p: RelevantPr) => string) =>
    prs.filter((p) => p.state === 'open' && ref(p) === branch).sort(newestFirst);
  return {
    branch,
    from: open(from, (p) => p.headRefName).filter((p) => !p.fromFork),
    into: open(into, (p) => p.baseRefName),
  };
}

/**
 * The open PRs from and into `branch`, asked of the forge as two listings
 * (none on a detached HEAD, null), then the task's `links` open now that
 * are neither (`linkedRelevantPrs`, its fresh answers kept with `note`;
 * null when that read failed). Rejects when the forge can't be asked for
 * the branch's.
 */
export async function listRelevantPrs(
  list: (filter: PrListFilter) => Promise<RelevantPr[]>,
  branch: string | null,
  links: readonly TaskPrLink[] = [],
  note: LinkedPrReads['note'] = () => {},
): Promise<RelevantPrs> {
  const own: BranchRelevantPrs = branch
    ? groupRelevantPrs(
        branch,
        ...(await Promise.all([list({ head: branch }), list({ base: branch })])),
      )
    : { branch: null, from: [], into: [] };
  const linked = await linkedRelevantPrs(links, [...own.from, ...own.into], {
    read: (numbers) => list({ numbers }),
    note,
  });
  return { ...own, linked };
}
