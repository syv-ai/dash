import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  ACCOUNT_NAME_MAX,
  DEFAULT_ACCOUNT_ID,
  accountName,
  isUnnamed,
  type Account,
  type AccountInput,
  type AccountSignIn,
} from '@shared/accounts';
import { caught } from '@shared/caught';
import { signInPtyId } from '@shared/ptyIds';
import { errorText } from '@renderer/lib';
import { bus, ipc, pickFolder, request, unwrap, useResource } from '@renderer/platform';
import { useAccounts } from '@renderer/state/accounts';
import { CommandTerminal } from '@renderer/features/terminal/views';
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Field,
  NoteLine,
  PathInput,
} from '@renderer/ui/blocks';
import { DisclosureButton } from '@renderer/ui/components';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  Form,
  Input,
  useModalClose,
} from '@renderer/ui/primitives';
import { accountSignIn, folderOf, suggestedFolder } from './accountActions';

/** Why a form was refused, and of which input it is said; null where it is of none. */
interface Refusal {
  text: string;
  field: AccountInput | null;
}

/** What a form's request answered with: whether it runs, and why it was refused. */
function useSubmit() {
  const [isBusy, setIsBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  /** `work` answers with a refusal it can place; what it throws is of no one input. */
  const submit = async (work: () => Promise<Refusal | void>) => {
    if (isBusy) return;
    setIsBusy(true);
    setRefusal(null);
    try {
      setRefusal((await work()) ?? null);
    } catch (err) {
      caught('accounts.save', err);
      setRefusal({ text: errorText(err), field: null });
    } finally {
      setIsBusy(false);
    }
  };
  return { isBusy, refusal, submit };
}

/** The page's button that adds an account: named first, then signed in to. */
export function AddAccount() {
  const [open, setOpen] = useState<'form' | Account | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen('form')}>
        <Plus size={14} strokeWidth={1.8} />
        Add account
      </Button>
      {open === 'form' && (
        <Dialog size="md" onClose={close}>
          <AddAccountForm onAdded={setOpen} />
        </Dialog>
      )}
      {open !== null && open !== 'form' && <SignInDialog account={open} onClose={close} />}
    </>
  );
}

function AddAccountForm({ onAdded }: { onAdded: (account: Account) => void }) {
  const close = useModalClose();
  const [name, setName] = useState('');
  /** As typed or picked; null while it follows the name. */
  const [typed, setTyped] = useState<string | null>(null);
  const [firstName, setFirstName] = useState('');
  const accounts = useAccounts((s) => s.accounts);
  const folder = typed ?? suggestedFolder(name, accounts.length + 1);
  const { isBusy, refusal, submit } = useSubmit();
  const [isFolderOpen, setIsFolderOpen] = useState(false);
  const first = accounts.find((a) => a.id === DEFAULT_ACCOUNT_ID);
  const asksFirst = !!first && isUnnamed(first);
  /** Where a refusal shows: at the foot too when the input it is of is gone. */
  const at = refusal?.field === 'firstName' && !asksFirst ? null : refusal?.field;
  const inputProps = (field: AccountInput) => ({ 'aria-invalid': at === field || undefined });
  const note = (field: AccountInput | null) =>
    refusal && at === field && <NoteLine tone="fail">{refusal.text}</NoteLine>;

  const add = async (): Promise<Refusal | void> => {
    const named = asksFirst && firstName.trim() ? { firstName } : {};
    const response = await ipc().invoke('accounts:add', { name, folder, ...named });
    if (!response.success && response.code === 'VALIDATION' && response.data) {
      const { field } = response.data;
      if (field === 'folder') setIsFolderOpen(true);
      return { text: response.error, field };
    }
    onAdded(unwrap(response));
  };
  return (
    <Form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(add);
      }}
    >
      <DialogHeader title="Add a Claude account" />
      <DialogBody>
        <p className="type-body">
          It starts with its own settings, plugins, skills and memory, and your global CLAUDE.md
          doesn&apos;t load there. Each project asks for trust once.
        </p>
        <Field label="Name" note={note('name')}>
          <Input
            {...inputProps('name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Work"
            maxLength={ACCOUNT_NAME_MAX}
            autoFocus
          />
        </Field>
        {asksFirst && (
          <Field label="Name the one you have now" trailing="optional" note={note('firstName')}>
            <Input
              {...inputProps('firstName')}
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="Personal"
              maxLength={ACCOUNT_NAME_MAX}
            />
          </Field>
        )}
        <Collapsible open={isFolderOpen} onOpenChange={setIsFolderOpen}>
          <DisclosureButton className="-ml-1.5 w-full">
            <span className="flex h-7 min-w-0 items-center gap-2">
              <span className="shrink-0 type-label">Folder</span>
              <span className="truncate type-caption">{folder}</span>
            </span>
          </DisclosureButton>
          <CollapsibleContent>
            <Field
              label="Folder path"
              hint="Where Claude Code keeps this account's sign-in, settings and conversations. Dash makes it if it isn't there, and uses one that is as it stands."
              note={note('folder')}
            >
              <PathInput
                {...inputProps('folder')}
                value={folder}
                onValueChange={setTyped}
                pickFolder={pickFolder}
                placeholder="~/.claude-work"
              />
            </Field>
          </CollapsibleContent>
        </Collapsible>
        {note(null)}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={isBusy || !name.trim() || !folder.trim()}>
          Add and sign in
        </Button>
      </DialogFooter>
    </Form>
  );
}

export function RenameAccountDialog({
  account,
  onClose,
}: {
  account: Account;
  onClose: () => void;
}) {
  return (
    <Dialog size="sm" onClose={onClose}>
      <RenameAccount account={account} />
    </Dialog>
  );
}

function RenameAccount({ account }: { account: Account }) {
  const close = useModalClose();
  const [name, setName] = useState(accountName(account));
  const { isBusy, refusal, submit } = useSubmit();
  return (
    <Form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(async () => {
          await request('accounts:rename', { id: account.id, name });
          close();
        });
      }}
    >
      <DialogHeader title="Rename the account" />
      <DialogBody>
        <Field label="Name" note={refusal && <NoteLine tone="fail">{refusal.text}</NoteLine>}>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={ACCOUNT_NAME_MAX}
            autoFocus
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={isBusy || !name.trim()}>
          Rename
        </Button>
      </DialogFooter>
    </Form>
  );
}

/** Claude Code's own sign-in for the account, in a small terminal; closing the dialog ends it. */
export function SignInDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  return (
    <Dialog size="lg" onClose={onClose}>
      <SignIn account={account} />
    </Dialog>
  );
}

function SignIn({ account }: { account: Account }) {
  const close = useModalClose();
  /** Whether the sign-in ran to its end, whatever came of it. */
  const [hasEnded, setHasEnded] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const reading = useResource(accountSignIn, account.id);
  // One from before the sign-in ended says nothing of what came of it.
  const signIn = reading.stale ? undefined : reading.data;
  const ptyId = signInPtyId(account.id);

  const end = () => {
    setHasEnded(true);
    accountSignIn.invalidate(account.id);
  };
  return (
    <>
      <DialogHeader
        title={`Sign in to ${accountName(account)}`}
        hint="This is Claude Code's own sign-in, which keeps the credential in the account's folder or your keychain. Dash never reads it."
        description={folderOf(account)}
      />
      <DialogBody>
        {hasEnded ? (
          <p className="type-body" role="status">
            {refusal ?? endedWords(signIn, reading.status === 'error')}
          </p>
        ) : (
          <CommandTerminal
            ptyId={ptyId}
            start={(size) =>
              void request('accounts:startSignIn', { id: account.id, ...size }).catch(
                (err: unknown) => {
                  caught('accounts.signIn', err);
                  setRefusal(errorText(err));
                  end();
                },
              )
            }
            onStarting={() => bus.on(`pty:exit:${ptyId}`, end)}
          />
        )}
      </DialogBody>
      <DialogFooter>
        {hasEnded && (refusal !== null || signIn?.signedIn === false) && (
          <Button
            variant="ghost"
            onClick={() => {
              setRefusal(null);
              setHasEnded(false);
            }}
          >
            Try again
          </Button>
        )}
        <Button onClick={close}>{signIn?.signedIn ? 'Done' : 'Close'}</Button>
      </DialogFooter>
    </>
  );
}

function endedWords(signIn: AccountSignIn | undefined, hasFailed: boolean): string {
  if (!signIn && hasFailed) return 'Claude Code didn’t say who is signed in.';
  if (!signIn) return 'Asking Claude Code who is signed in…';
  if (!signIn.signedIn) return 'Nobody is signed in yet.';
  return `Signed in${signIn.email ? ` as ${signIn.email}` : ''}.`;
}
