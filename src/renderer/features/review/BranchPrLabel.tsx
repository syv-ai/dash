import { ConnectAdoButton } from './ConnectAdo';
import { PrBadge } from './PrBadge';
import type { BranchPrs } from './prDetectionTargets';

/**
 * The task header's PR label: the branch's PR (`PrBadge` on its icon
 * button), or, when the project's Azure DevOps connection is missing or
 * refused, the offer to connect it, so "not set up" never reads as "no PR".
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
  if (prs?.unreachable) {
    return <ConnectAdoButton projectId={projectId} unreachable={prs.unreachable} />;
  }
  return <PrBadge prs={prs?.current ?? []} allPrs={prs?.all} taskId={taskId} variant="button" />;
}
