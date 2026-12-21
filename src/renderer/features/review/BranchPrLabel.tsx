import { useRef } from 'react';
import { ConnectForgeButton } from './ConnectForge';
import { PrBadge } from './PrBadge';
import type { BranchPrs } from './prDetectionTargets';

/**
 * The task header's PR label: the branch's PR, or one linked to the task
 * (`PrBadge` on its icon button), or, when the project's forge can't be asked for a reason the
 * person can fix (no Azure DevOps connection or a refused one, the GitHub
 * CLI signed out or missing), the offer to fix it, so "not set up" never
 * reads as "no PR". When the offer gives way with its popover open, the
 * PR button takes the focus (`returnFocus`).
 */
export function BranchPrLabel({
  prs,
  projectId,
  taskId,
}: {
  prs: BranchPrs | undefined;
  projectId: string;
  taskId: string;
}) {
  const prButton = useRef<HTMLButtonElement>(null);
  if (prs?.unreachable) {
    return (
      <ConnectForgeButton
        projectId={projectId}
        unreachable={prs.unreachable}
        returnFocus={prButton}
      />
    );
  }
  return (
    <PrBadge
      ref={prButton}
      prs={prs?.current ?? []}
      allPrs={prs?.all}
      linkedPrs={prs?.linked}
      taskId={taskId}
      variant="button"
    />
  );
}
