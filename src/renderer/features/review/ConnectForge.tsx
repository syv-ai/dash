import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import { Unplug } from 'lucide-react';
import type { ConnectionNeeded } from '@shared/pr';
import {
  Button,
  Code,
  Popover,
  PopoverContent,
  PopoverTrigger,
  TextLink,
} from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { CopyButton } from '@renderer/ui/blocks';
import { useUi } from '@renderer/state/ui';
import { checkForgeAgain, checkingForge, onCheckingForge } from '@renderer/state/projects';
import { cn } from '@renderer/lib';
import { useResource } from '@renderer/platform';
import { adoAzTenants } from './prStore';

/**
 * How the person makes the fix: a saved PAT's in the Azure DevOps connect
 * dialog (filled from the remote);
 * a forge CLI's in a terminal (`command`, after installing it from
 * `install`), which Dash can't watch, so the offer asks again when told to,
 * and says `still` when the answer changes nothing. `tenant`: the command
 * names the organization's Entra tenant once Dash knows it. `instead`: the
 * way round the CLI, the PAT dialog.
 */
type Act =
  | { kind: 'ado-dialog' }
  | {
      kind: 'cli-terminal';
      command: string;
      still: string;
      install?: { href: string; text: string };
      tenant?: true;
      /** After the tenant: `az login` refuses an account with no Azure subscription without it. */
      flags?: string;
      instead?: string;
    };

interface Offer {
  /** The action's name: the header button's, the link's. */
  label: string;
  /** Why there are no `listed` (pull requests, issues…) to show, as a
   *  tooltip, a popover or an empty state says it. */
  why: (listed: string) => string;
  /** The same, as the start of a sentence the offer ends. */
  note: (listed: string) => string;
  act: Act;
}

const PRS = 'pull requests';

/** Each reason's offer: the one place the offers differ by forge. */
const OFFERS: Record<ConnectionNeeded, Offer> = {
  reconnect: {
    label: 'Reconnect Azure DevOps',
    why: (listed) =>
      `Azure DevOps refused this project's personal access token (expired, revoked, or without access to this repository), or Dash can't read the one it saved, so Dash can't show its ${listed}.`,
    note: (listed) => `This project's token doesn't work, so no ${listed} to show.`,
    act: { kind: 'ado-dialog' },
  },
  'az-signed-out': {
    label: 'Sign in to Azure DevOps',
    why: (listed) =>
      `Dash reads Azure DevOps through the Azure CLI, which isn't signed in to this organization (or its login can't read this repository), so Dash can't show this project's ${listed}. Signing in signs the Azure CLI in to the organization's tenant.`,
    note: (listed) => `The Azure CLI isn't signed in, so no ${listed} to show.`,
    act: {
      kind: 'cli-terminal',
      command: 'az login',
      still: 'Still not signed in.',
      tenant: true,
      flags: '--allow-no-subscriptions',
      instead: 'Use a token instead',
    },
  },
  'az-missing': {
    label: 'Install the Azure CLI',
    why: (listed) =>
      `Dash reads Azure DevOps through the Azure CLI, which isn't installed (or isn't on Dash's PATH), so Dash can't show this project's ${listed}. Signing in signs the Azure CLI in to the organization's tenant.`,
    note: (listed) => `The Azure CLI isn't installed, so no ${listed} to show.`,
    act: {
      kind: 'cli-terminal',
      command: 'az login',
      flags: '--allow-no-subscriptions',
      still: "Still can't find the Azure CLI.",
      install: {
        href: 'https://learn.microsoft.com/cli/azure/install-azure-cli',
        text: 'learn.microsoft.com',
      },
      tenant: true,
      instead: 'Use a token instead',
    },
  },
  'gh-signed-out': {
    label: 'Sign in to GitHub',
    why: (listed) =>
      `Dash reads GitHub through the GitHub CLI, which isn't signed in, so Dash can't show this project's ${listed}.`,
    note: (listed) => `The GitHub CLI isn't signed in, so no ${listed} to show.`,
    act: { kind: 'cli-terminal', command: 'gh auth login', still: 'Still not signed in.' },
  },
  'gh-missing': {
    label: 'Install the GitHub CLI',
    why: (listed) =>
      `Dash reads GitHub through the GitHub CLI, which isn't installed (or isn't on Dash's PATH), so Dash can't show this project's ${listed}.`,
    note: (listed) => `The GitHub CLI isn't installed, so no ${listed} to show.`,
    act: {
      kind: 'cli-terminal',
      command: 'gh auth login',
      still: "Still can't find the GitHub CLI.",
      install: { href: 'https://cli.github.com', text: 'cli.github.com' },
    },
  },
};

/** Where the offer shows: the task header's PR slot, the task details'
 *  Pull requests section, the project's Pull requests tab. */
type Place = 'button' | 'note' | 'action';

interface ConnectForgeProps {
  projectId: string;
  /** Why the list can't be listed. */
  unreachable: ConnectionNeeded;
  /** What the place lists, in running text; pull requests unless named. */
  listed?: string;
}

interface ConnectForgeButtonProps extends ConnectForgeProps {
  /** Where the focus goes when the offer gives way while its popover holds
   *  it (gh found signed in): the PR button now in its place. */
  returnFocus?: RefObject<HTMLButtonElement | null>;
}

/** Why the project's `listed` can't be listed, as an empty state's description. */
export const connectForgeWhy = (unreachable: ConnectionNeeded, listed = PRS): string =>
  OFFERS[unreachable].why(listed);

/** Where a PR's icon button would be (the task header): the offer, on the same 30px square. */
export const ConnectForgeButton = (props: ConnectForgeButtonProps) => (
  <ForgeOffer {...props} place="button" />
);

/** The offer as a line of text, for a section that would list the PRs (the task details). */
export const ConnectForgeNote = (props: ConnectForgeProps) => (
  <ForgeOffer {...props} place="note" />
);

/** The offer as an empty state's action (the project's Pull requests tab). */
export const ConnectForgeAction = (props: ConnectForgeProps) => (
  <ForgeOffer {...props} place="action" />
);

function ForgeOffer({
  projectId,
  unreachable,
  listed = PRS,
  place,
  returnFocus,
}: ConnectForgeButtonProps & { place: Place }) {
  const offer = OFFERS[unreachable];
  const { act } = offer;
  return act.kind === 'ado-dialog' ? (
    <DialogOffer projectId={projectId} offer={offer} listed={listed} place={place} />
  ) : (
    <TerminalOffer
      projectId={projectId}
      unreachable={unreachable}
      offer={offer}
      act={act}
      listed={listed}
      place={place}
      returnFocus={returnFocus}
    />
  );
}

const icon = <Unplug size={14} strokeWidth={1.8} />;

/** Open the project's Azure DevOps connect dialog (F8's PAT form). */
const connectAdo = (projectId: string) => useUi.getState().offerAdoSetup(projectId);

/** A saved PAT: each place opens the project's connect dialog. */
function DialogOffer({
  projectId,
  offer,
  listed,
  place,
}: {
  projectId: string;
  offer: Offer;
  listed: string;
  place: Place;
}) {
  const connect = () => connectAdo(projectId);
  if (place === 'button') {
    return (
      <IconButton title={offer.label} description={offer.why(listed)} onClick={connect}>
        {icon}
      </IconButton>
    );
  }
  if (place === 'note') {
    return (
      <p className="type-caption">
        {offer.note(listed)} <TextLink onClick={connect}>{offer.label}</TextLink>
      </p>
    );
  }
  return (
    <Button variant="secondary" size="sm" onClick={connect}>
      {offer.label}
    </Button>
  );
}

/**
 * "Check again" (`checkForgeAgain`) and its polite status line: Checking…
 * while the project's one check runs, whichever offer was pressed, then, if
 * this offer still stands for the reason it was pressed for, `still`. A
 * button (`as="button"`), with `beside` between it and its status line, or,
 * in running text, a link.
 */
function CheckAgain({
  projectId,
  unreachable,
  still,
  as,
  beside,
}: {
  projectId: string;
  unreachable: ConnectionNeeded;
  still: string;
  as: 'button' | 'link';
  beside?: ReactNode;
}) {
  const checking = useSyncExternalStore(onCheckingForge, () => checkingForge(projectId));
  const [pressed, setPressed] = useState<{ for: ConnectionNeeded; answered: boolean } | null>(null);
  const check = () => {
    setPressed({ for: unreachable, answered: false });
    void checkForgeAgain(projectId).then(() => setPressed((p) => p && { ...p, answered: true }));
  };
  const label = checking ? 'Checking…' : 'Check again';
  const said = checking
    ? 'Checking…'
    : pressed?.answered && pressed.for === unreachable
      ? still
      : '';
  // Always there, so a screen reader hears it fill; hidden while empty, so it leaves no gap.
  const status = (
    <span role="status" className={cn('empty:hidden', as === 'button' && 'type-caption')}>
      {said}
    </span>
  );
  if (as === 'link') {
    return (
      <>
        <TextLink onClick={check}>{label}</TextLink>. {status}
      </>
    );
  }
  return (
    <>
      {/* Enabled while checking: a disabled button would drop the focus. A press joins the check. */}
      <Button variant="secondary" size="sm" onClick={check}>
        {label}
      </Button>
      {beside}
      {status}
    </>
  );
}

/** `act`'s command to copy, with `--tenant` once the project's tenant is known. */
function CliCommand({
  projectId,
  act,
}: {
  projectId: string;
  act: Extract<Act, { kind: 'cli-terminal' }>;
}) {
  const tenant = useResource(adoAzTenants, act.tenant ? projectId : null).data;
  const command = [act.command, tenant && `--tenant ${tenant}`, act.flags]
    .filter(Boolean)
    .join(' ');
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      <Code>{command}</Code>
      <CopyButton text={command} title="Copy command" />
    </span>
  );
}

/** A forge CLI: the command to run (copyable), where to install the CLI
 *  first when it is missing, "Check again", and the way round it if any. */
function TerminalOffer({
  projectId,
  unreachable,
  offer,
  act,
  listed,
  place,
  returnFocus,
}: {
  projectId: string;
  unreachable: ConnectionNeeded;
  offer: Offer;
  act: Extract<Act, { kind: 'cli-terminal' }>;
  listed: string;
  place: Place;
  returnFocus?: RefObject<HTMLButtonElement | null>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const whyId = useId();
  // A clause ending on the command, so no full stop follows its copy button.
  const steps = (
    <span>
      {act.install ? (
        <>
          Install it from <TextLink href={act.install.href}>{act.install.text}</TextLink> (Dash may
          need a restart to find it), then run{' '}
        </>
      ) : (
        'In a terminal, run '
      )}
      <CliCommand projectId={projectId} act={act} />
    </span>
  );
  const checkAgain = (as: 'button' | 'link') => (
    <CheckAgain
      projectId={projectId}
      unreachable={unreachable}
      still={act.still}
      as={as}
      beside={
        as === 'button' &&
        act.instead && (
          <Button variant="ghost" size="sm" onClick={() => connectAdo(projectId)}>
            {act.instead}
          </Button>
        )
      }
    />
  );
  const insteadLink = act.instead && (
    <TextLink onClick={() => connectAdo(projectId)}>{act.instead}</TextLink>
  );
  if (place === 'button') {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <IconButton ref={trigger} title={offer.label} description={offer.why(listed)}>
            {icon}
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-80"
          aria-labelledby={whyId}
          onCloseAutoFocus={(event) => {
            // The offer gave way (gh signed in) with its popover open: its
            // trigger is gone, so the focus goes to the PR button now in its
            // place. With no PR there, Radix's own fallback stands: body.
            const to = returnFocus?.current;
            if (trigger.current || !to) return;
            event.preventDefault();
            to.focus();
          }}
        >
          <div className="grid gap-2.5 p-3.5 type-body">
            <p id={whyId}>{offer.why(listed)}</p>
            <p>{steps}</p>
            <div className="flex items-center gap-2.5">{checkAgain('button')}</div>
          </div>
        </PopoverContent>
      </Popover>
    );
  }
  if (place === 'note') {
    return (
      <p className="type-caption">
        {offer.note(listed)} {steps}, then {checkAgain('link')} {insteadLink}
      </p>
    );
  }
  return (
    <div className="grid justify-items-center gap-2.5">
      <p className="type-caption">{steps}</p>
      {act.instead ? (
        <div className="flex items-center gap-2.5">{checkAgain('button')}</div>
      ) : (
        checkAgain('button')
      )}
    </div>
  );
}
