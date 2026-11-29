import { Unplug } from 'lucide-react';
import type { ConnectionNeeded } from '@shared/types';
import { Button, TextLink } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { useUi } from '@renderer/state/ui';

/** Open the project's "Connect Azure DevOps" dialog, filled from its remote:
 *  a first connection and a new PAT for a refused one alike. */
const connectAdo = (projectId: string) => useUi.getState().offerAdoSetup(projectId);

interface ConnectAdoProps {
  projectId: string;
  /** Why the PRs can't be listed: no connection, or a refused one. */
  unreachable: ConnectionNeeded;
}

const LABEL: Record<ConnectionNeeded, string> = {
  'not-configured': 'Connect Azure DevOps',
  reconnect: 'Reconnect Azure DevOps',
};

/** Why there are no PRs, as the offer's tooltip says it. */
const WHY: Record<ConnectionNeeded, string> = {
  'not-configured':
    "This project has no Azure DevOps connection, so Dash can't show its pull requests.",
  reconnect:
    "Azure DevOps refused this project's personal access token (expired, revoked, or without access to this repository), so Dash can't show its pull requests.",
};

/** The same, as the start of a sentence the link ends. */
const NOTE: Record<ConnectionNeeded, string> = {
  'not-configured': 'No Azure DevOps connection, so no pull requests to show.',
  reconnect: "Azure DevOps refused this project's token, so no pull requests to show.",
};

/** Why the project's PRs can't be listed, as an empty state's description. */
export const connectAdoWhy = (unreachable: ConnectionNeeded): string => WHY[unreachable];

/** Where a PR's icon button would be (the task header): the offer, on the same 30px square. */
export function ConnectAdoButton({ projectId, unreachable }: ConnectAdoProps) {
  return (
    <IconButton
      title={LABEL[unreachable]}
      description={WHY[unreachable]}
      onClick={() => connectAdo(projectId)}
    >
      <Unplug size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/** The offer as a line of text, for a section that would list the PRs (the task details). */
export function ConnectAdoNote({ projectId, unreachable }: ConnectAdoProps) {
  return (
    <p className="type-caption">
      {NOTE[unreachable]}{' '}
      <TextLink onClick={() => connectAdo(projectId)}>{LABEL[unreachable]}</TextLink>
    </p>
  );
}

/** The offer as an empty state's action (the project's Pull requests tab). */
export function ConnectAdoAction({ projectId, unreachable }: ConnectAdoProps) {
  return (
    <Button variant="secondary" size="sm" onClick={() => connectAdo(projectId)}>
      {LABEL[unreachable]}
    </Button>
  );
}
