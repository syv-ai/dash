import { Button, TextLink, Tooltip } from '@renderer/ui/primitives';
import { useUi } from '@renderer/state/ui';
import { PrBadge } from './PrBadge';
import type { BranchPrs } from './prDetectionTargets';

/** Open the project's "Connect Azure DevOps" dialog, filled from its remote. */
const connectAdo = (projectId: string) => useUi.getState().offerAdoSetup(projectId);

const CONNECT = 'Connect Azure DevOps';
const WHY = "This project has no Azure DevOps connection, so Dash can't show its pull requests";

/** Where a PR would show, for a project with no Azure DevOps connection: a quiet offer to connect. */
export function ConnectAdoButton({ projectId }: { projectId: string }) {
  return (
    <Tooltip content={WHY}>
      <Button variant="ghost" size="sm" onClick={() => connectAdo(projectId)}>
        {CONNECT}
      </Button>
    </Tooltip>
  );
}

/** The same offer as a line of text, for a section that would list the PRs. */
export function ConnectAdoNote({ projectId }: { projectId: string }) {
  return (
    <p className="type-caption">
      No Azure DevOps connection, so no pull requests to show.{' '}
      <TextLink onClick={() => connectAdo(projectId)}>{CONNECT}</TextLink>
    </p>
  );
}

/**
 * The task header's PR label: the branch's PR (`PrBadge` on its icon
 * button), or, when the project's Azure DevOps connection is missing, the
 * offer to connect it, so "not set up" never reads as "no PR".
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
  if (prs?.unreachable === 'not-configured') return <ConnectAdoButton projectId={projectId} />;
  return <PrBadge prs={prs?.current ?? []} allPrs={prs?.all} taskId={taskId} variant="button" />;
}
