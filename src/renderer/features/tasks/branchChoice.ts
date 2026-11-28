import type { BranchInfo } from '@shared/types';

/** The branch New task starts on: the project's default base (`baseRef`) when listed, else the first. */
export function defaultBranch(
  branches: readonly BranchInfo[],
  baseRef?: string,
): BranchInfo | null {
  const base = baseRef ? branches.find((b) => b.ref === baseRef || b.name === baseRef) : undefined;
  return base ?? branches[0] ?? null;
}

/** The picker's list: PR heads fetched in the dialog first, unless the list has them already. */
export function withPrBranches(
  prBranches: readonly BranchInfo[],
  listed: readonly BranchInfo[],
): BranchInfo[] {
  return [...prBranches.filter((p) => !listed.some((b) => b.name === p.name)), ...listed];
}
