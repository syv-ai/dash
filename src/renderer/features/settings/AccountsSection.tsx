import { useState } from 'react';
import { LogIn, Pencil, Plus, Trash2 } from 'lucide-react';
import { DEFAULT_ACCOUNT_ID, type Account } from '@shared/accounts';
import { useResource } from '@renderer/platform';
import { useAccounts } from '@renderer/state/accounts';
import { showLimits } from '@renderer/features/usage';
import { setAccount } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { FormSection, SettingRow } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { Button, TextLink } from '@renderer/ui/primitives';
import { accountSignIn, folderOf, removeAccount } from './accountActions';
import { AddAccountDialog, RenameAccountDialog, SignInDialog } from './AccountDialogs';

const APP = { scope: 'app' } as const;

type Open = { dialog: 'add' } | { dialog: 'rename' | 'signIn'; account: Account };

/** Settings › Claude › Accounts: each with who is signed in, and what adds, renames and removes one. */
export function AccountsSection() {
  const accounts = useAccounts((s) => s.accounts);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  return (
    <FormSection
      title="Accounts"
      hint={{
        title: 'Tasks on more than one Claude account',
        body: 'Each account is a Claude Code folder with a sign-in of its own, so tasks run side by side on several. Once there are two, choose one here for the app, in Project settings, in New task or in a task’s Details.',
      }}
      action={
        <>
          {accounts.length > 1 && <TextLink onClick={showLimits}>Limits</TextLink>}
          <Button size="sm" variant="ghost" onClick={() => setOpen({ dialog: 'add' })}>
            <Plus size={14} strokeWidth={1.8} />
            Add account
          </Button>
        </>
      }
    >
      {accounts.map((account) => (
        <AccountRow
          key={account.id}
          account={account}
          onRename={() => setOpen({ dialog: 'rename', account })}
          onSignIn={() => setOpen({ dialog: 'signIn', account })}
        />
      ))}

      <AppAccount />

      {open?.dialog === 'add' && (
        <AddAccountDialog
          onClose={close}
          onAdded={(account) => setOpen({ dialog: 'signIn', account })}
        />
      )}
      {open?.dialog === 'rename' && <RenameAccountDialog account={open.account} onClose={close} />}
      {open?.dialog === 'signIn' && <SignInDialog account={open.account} onClose={close} />}
    </FormSection>
  );
}

/** The account what sets none runs on: only with one to choose. */
function AppAccount() {
  const level = useAccountLevel(APP);
  return (
    <AccountField
      label="Tasks run on"
      level={level}
      own={level && (level.own ?? level.inherited.value)}
      inherits={false}
      hint="Every project and task without an account of its own starts on this one. A task with a conversation stays on the account that is on."
      onPick={(id) => void setAccount(APP, id)}
    />
  );
}

function AccountRow({
  account,
  onRename,
  onSignIn,
}: {
  account: Account;
  onRename: () => void;
  onSignIn: () => void;
}) {
  const { data, status } = useResource(accountSignIn, account.id);
  const who = data
    ? data.signedIn
      ? `Signed in${data.email ? ` as ${data.email}` : ''}`
      : 'Not signed in'
    : status === 'error'
      ? 'Sign-in unknown'
      : null;
  return (
    <SettingRow
      label={account.name}
      note={[who, folderOf(account)].filter(Boolean).join(' · ')}
      control={
        <div className="flex items-center gap-1">
          {data?.signedIn === false && (
            <Button size="sm" variant="secondary" onClick={onSignIn}>
              <LogIn size={14} strokeWidth={1.8} />
              Sign in
            </Button>
          )}
          <IconButton size="sm" title={`Rename ${account.name}`} onClick={onRename}>
            <Pencil size={14} strokeWidth={1.8} />
          </IconButton>
          {account.id !== DEFAULT_ACCOUNT_ID && (
            <IconButton
              size="sm"
              title={`Remove ${account.name}`}
              onClick={() => void removeAccount(account)}
            >
              <Trash2 size={14} strokeWidth={1.8} />
            </IconButton>
          )}
        </div>
      }
    />
  );
}
