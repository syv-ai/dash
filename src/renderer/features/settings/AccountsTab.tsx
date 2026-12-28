import { useState } from 'react';
import { CirclePlay, FolderOpen, LogIn, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import {
  accountName,
  DEFAULT_ACCOUNT_ID,
  type Account,
  type AccountSignIn,
} from '@shared/accounts';
import type { Project } from '@shared/types';
import { plural } from '@renderer/lib';
import { useResource, type ResourceState } from '@renderer/platform';
import { accountTaskCounts, useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { limitFigures, showLimits } from '@renderer/features/usage';
import { setAccount } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { FormSection, SettingRow } from '@renderer/ui/blocks';
import { IconButton, Segmented, TruncatedText } from '@renderer/ui/components';
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
} from '@renderer/ui/primitives';
import { accountSignIn, removeAccount, showAccountFolder } from './accountActions';
import { RenameAccountDialog, SignInDialog } from './AccountDialogs';

const APP = { scope: 'app' } as const;
const icon = { size: 14, strokeWidth: 1.8 } as const;

export const ACCOUNTS_HINT = {
  title: 'Tasks on more than one Claude account',
  body: 'Each account is a Claude Code folder with a sign-in of its own, so tasks run side by side on several. A conversation stays on its account until you move the task, from its menu or Details.',
};

/** Settings › Accounts: who each is and what uses it, where new tasks start, and whose limits show. */
export function AccountsTab() {
  const accounts = useAccounts((s) => s.accounts);
  const level = useAccountLevel(APP);
  const startsOn = level && (level.own ?? level.inherited.value);
  const hasChoice = accounts.length > 1;
  return (
    <>
      <div className="grid grid-cols-1 gap-2">
        {accounts.map((account) => (
          <AccountCard
            key={account.id}
            account={account}
            isStart={account.id === startsOn}
            canStart={!!startsOn && account.id !== startsOn}
          />
        ))}
      </div>
      {hasChoice && <ProjectAccounts />}
      {hasChoice && <LimitCirclesRow />}
    </>
  );
}

function AccountCard({
  account,
  isStart,
  canStart,
}: {
  account: Account;
  /** New tasks start on it, where there are several to start on. */
  isStart: boolean;
  /** They can be made to. */
  canStart: boolean;
}) {
  const [dialog, setDialog] = useState<'rename' | 'signIn' | null>(null);
  const signIn = useResource(accountSignIn, account.id);
  const name = accountName(account);
  const isSignedOut = signIn.data?.signedIn === false;
  const close = () => setDialog(null);
  return (
    <Card padding="none" aria-label={name}>
      <div className="flex items-center gap-3 py-3 pr-3 pl-4">
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-0.5">
          <div className="flex min-h-5 min-w-0 items-center gap-2">
            <h3 className="min-w-0 type-heading">
              <TruncatedText text={name} />
            </h3>
            {isStart && <Badge size="sm">New tasks start here</Badge>}
          </div>
          <Uses account={account} signIn={signIn} />
        </div>
        {isSignedOut && (
          <Button size="sm" variant="secondary" onClick={() => setDialog('signIn')}>
            <LogIn {...icon} />
            Sign in
          </Button>
        )}
        <Limits accountId={account.id} name={name} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton size="sm" title={`More for ${name}`}>
              <MoreHorizontal {...icon} />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canStart && (
              <DropdownMenuItem onSelect={() => void setAccount(APP, account.id)}>
                <CirclePlay {...icon} />
                Start new tasks here
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setDialog('rename')}>
              <Pencil {...icon} />
              Rename…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog('signIn')}>
              <LogIn {...icon} />
              {isSignedOut ? 'Sign in…' : 'Sign in again…'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void showAccountFolder(account)}>
              <FolderOpen {...icon} />
              Show its folder
            </DropdownMenuItem>
            {account.id !== DEFAULT_ACCOUNT_ID && (
              <DropdownMenuItem variant="destructive" onSelect={() => void removeAccount(account)}>
                <Trash2 {...icon} />
                Remove…
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {dialog === 'rename' && <RenameAccountDialog account={account} onClose={close} />}
        {dialog === 'signIn' && <SignInDialog account={account} onClose={close} />}
      </div>
    </Card>
  );
}

/** Who is signed in to the account, and how many tasks are on it. */
function Uses({
  account,
  signIn,
}: {
  account: Account;
  signIn: Pick<ResourceState<AccountSignIn>, 'data' | 'status'>;
}) {
  const counts = useResource(accountTaskCounts, 'all');
  const who = signIn.data
    ? signIn.data.signedIn
      ? (signIn.data.email ?? 'Signed in')
      : 'Not signed in'
    : signIn.status === 'error'
      ? 'Sign-in unknown'
      : null;
  const hasCount = counts.data !== undefined || counts.status !== 'error';
  return (
    <div className="flex h-4 min-w-0 items-center gap-1 type-caption">
      {who === null ? <Skeleton className="h-3 w-36" /> : <TruncatedText text={who} />}
      {hasCount && (
        <>
          <span aria-hidden>·</span>
          {counts.data ? (
            <span className="shrink-0 tabular-nums">
              {plural(counts.data[account.id] ?? 0, 'task')}
            </span>
          ) : (
            <Skeleton className="h-3 w-10" />
          )}
        </>
      )}
    </div>
  );
}

/** The account's limits in words; a press leads to every account's. */
function Limits({ accountId, name }: { accountId: string; name: string }) {
  const figures = limitFigures(useRuntime((s) => s.limitUsage[accountId]?.shown));
  const words = figures.map((f) => f.text);
  return (
    <Button
      variant="figure"
      aria-label={`${name}: ${words.join(', ') || 'no limits read yet'}: show Settings › Usage`}
      onClick={showLimits}
      className="shrink-0"
    >
      <span className="grid justify-items-end px-1.5 py-0.5 type-caption tabular-nums">
        {words.length > 0 ? words.map((w) => <span key={w}>{w}</span>) : 'No figures yet'}
      </span>
    </Button>
  );
}

/** Each project with its account. Nothing without projects. */
function ProjectAccounts() {
  const projects = useProjects((s) => s.projects);
  if (projects.length === 0) return null;
  return (
    <FormSection title="Projects">
      <p className="type-caption pb-1">
        A project follows “New tasks start here” until you give it an account of its own.
      </p>
      {projects.map((project) => (
        <ProjectAccount key={project.id} project={project} />
      ))}
    </FormSection>
  );
}

function ProjectAccount({ project }: { project: Project }) {
  const place = { scope: 'project', id: project.id } as const;
  const level = useAccountLevel(place);
  return (
    <AccountField
      label={project.name}
      aria-label={`Account for ${project.name}`}
      level={level}
      onPick={(id) => void setAccount(place, id)}
    />
  );
}

/** Whose limits the task sidebar's circles are. */
function LimitCirclesRow() {
  const circles = useSettings((s) => s.limitCircles);
  const setCircles = useSettings((s) => s.setLimitCircles);
  const isShown = useSettings((s) => s.showRateLimits);
  return (
    <FormSection>
      <SettingRow
        label="Limit circles"
        note={
          isShown
            ? 'At the top of the task sidebar, and on its rail.'
            : 'Hidden while Show rate limits is off in Usage.'
        }
        control={
          <Segmented
            aria-label="Limit circles"
            fullWidth={false}
            size="sm"
            value={circles}
            options={[
              { value: 'task', label: 'This task’s account' },
              { value: 'every', label: 'Every account' },
            ]}
            onChange={setCircles}
          />
        }
      />
    </FormSection>
  );
}
