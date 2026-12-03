import type { BranchInfo } from './git';

/**
 * The branch New task starts on: the project's default branch
 * (`ProjectDefaultBranch.ref`) when listed, else the first. Main counts this
 * one's ahead/behind before the dialog's fetch lands, so both processes pick it here.
 */
export function defaultBranch(
  branches: readonly BranchInfo[],
  defaultRef?: string,
): BranchInfo | null {
  const base = defaultRef
    ? branches.find((b) => b.ref === defaultRef || b.name === defaultRef)
    : undefined;
  return base ?? branches[0] ?? null;
}
