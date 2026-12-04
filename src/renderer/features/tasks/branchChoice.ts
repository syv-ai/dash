import { defaultBranch } from '@shared/newTaskBranch';
import type { BranchInfo } from '@shared/git';

/*
 * New task's branch as its list changes under it: the known branches (a project
 * switch lists local refs only, never fetching), then the fetched ones.
 */

/**
 * The picked branch, read again from the list for the fetch's ahead/behind;
 * null once the list no longer has it (the fetch pruned it). A picked PR head
 * stays: the listing never has it.
 */
export function readPick(
  pick: BranchInfo | null,
  listed: readonly BranchInfo[],
  prBranches: readonly BranchInfo[],
): BranchInfo | null {
  if (!pick) return null;
  if (prBranches.some((p) => p.ref === pick.ref)) return pick;
  return listed.find((b) => b.ref === pick.ref) ?? null;
}

/** The branch shown without a pick: the default first shown while listed, so a fetch
 *  putting a newer branch first doesn't move it; else the default. */
export function shownDefault(
  listed: readonly BranchInfo[],
  shownDefaultRef: string | null,
  defaultRef?: string,
): BranchInfo | null {
  const shown = shownDefaultRef ? listed.find((b) => b.ref === shownDefaultRef) : undefined;
  return shown ?? defaultBranch(listed, defaultRef);
}

/** The picker's list: PR heads fetched in the dialog first, unless the list has them already. */
export function withPrBranches(
  prBranches: readonly BranchInfo[],
  listed: readonly BranchInfo[],
): BranchInfo[] {
  return [...prBranches.filter((p) => !listed.some((b) => b.name === p.name)), ...listed];
}
