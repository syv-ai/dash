import type { BranchInfo } from '@shared/types';

/** The branch New task starts on: the project's default base (`baseRef`) when listed, else the first. */
export function defaultBranch(
  branches: readonly BranchInfo[],
  baseRef?: string,
): BranchInfo | null {
  const base = baseRef ? branches.find((b) => b.ref === baseRef || b.name === baseRef) : undefined;
  return base ?? branches[0] ?? null;
}

/**
 * The branch New task works on, as `listed` changes under it (the known
 * branches, then the fetched ones). A pick is read again from the list, for
 * the fetch's ahead/behind, and dropped once the list no longer has it (pruned);
 * a picked PR head stays. Without a pick, the default first shown stays put.
 */
export function resolveBranch(o: {
  listed: readonly BranchInfo[];
  prBranches: readonly BranchInfo[];
  pick: BranchInfo | null;
  shownDefaultRef: string | null;
  baseRef?: string;
}): BranchInfo | null {
  const { listed, pick } = o;
  if (pick) {
    if (o.prBranches.some((p) => p.ref === pick.ref)) return pick;
    const current = listed.find((b) => b.ref === pick.ref);
    if (current) return current;
  }
  const shown = o.shownDefaultRef ? listed.find((b) => b.ref === o.shownDefaultRef) : undefined;
  return shown ?? defaultBranch(listed, o.baseRef);
}

/** The picker's list: PR heads fetched in the dialog first, unless the list has them already. */
export function withPrBranches(
  prBranches: readonly BranchInfo[],
  listed: readonly BranchInfo[],
): BranchInfo[] {
  return [...prBranches.filter((p) => !listed.some((b) => b.name === p.name)), ...listed];
}
