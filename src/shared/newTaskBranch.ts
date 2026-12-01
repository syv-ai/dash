import type { BranchInfo } from './types';

/**
 * The branch New task starts on: the project's default base (`baseRef`) when
 * listed, else the first. Main counts this one's ahead/behind before the
 * dialog's fetch lands, so both processes pick it here.
 */
export function defaultBranch(
  branches: readonly BranchInfo[],
  baseRef?: string,
): BranchInfo | null {
  const base = baseRef ? branches.find((b) => b.ref === baseRef || b.name === baseRef) : undefined;
  return base ?? branches[0] ?? null;
}
