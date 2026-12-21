import type { PrListFilter } from '@main/services/forge';
import { samePr, type PrRef, type RelevantPr, type RelevantPrs } from '@shared/pr';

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

/** The open PRs among `open` that are linked to the task, newest first, but
 *  those the branch's own already list. */
function linkedRelevantPrs(
  open: readonly RelevantPr[],
  linked: readonly PrRef[],
  own: BranchRelevantPrs,
): RelevantPr[] {
  const listed = [...own.from, ...own.into];
  const has = (prs: readonly PrRef[], p: RelevantPr) => prs.some((r) => samePr(r, p));
  return open
    .filter((p) => p.state === 'open' && has(linked, p) && !has(listed, p))
    .sort(newestFirst);
}

/** The open PRs from and into `branch`, asked of the forge as two listings
 *  (none on a detached HEAD, null), and those of `linked` still open, from
 *  the unfiltered listing, asked only when there are links. Rejects when the
 *  forge can't be asked. */
export async function listRelevantPrs(
  list: (filter?: PrListFilter) => Promise<RelevantPr[]>,
  branch: string | null,
  linked: readonly PrRef[] = [],
): Promise<RelevantPrs> {
  const none = Promise.resolve([]);
  const [from, into, open] = await Promise.all([
    branch ? list({ head: branch }) : none,
    branch ? list({ base: branch }) : none,
    linked.length > 0 ? list() : none,
  ]);
  const own = branch ? groupRelevantPrs(branch, from, into) : { branch: null, from: [], into: [] };
  return { ...own, linked: linkedRelevantPrs(open, linked, own) };
}
