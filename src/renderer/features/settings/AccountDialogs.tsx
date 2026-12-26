import { useState } from 'react';
import { ACCOUNT_NAME_MAX, type Account, type AccountSignIn } from '@shared/accounts';
import { caught } from '@shared/caught';
import { signInPtyId } from '@shared/ptyIds';
import { slugify } from '@shared/slug';
import { errorText } from '@renderer/lib';
import { bus, pickFolder, request, useResource } from '@renderer/platform';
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
import { Button, Form, Input, useModalClose } from '@renderer/ui/primitives';
import { accountSignIn, folderOf, suggestedFolder } from './accountActions';

/** What a form's request answered with: whether it runs, and why it was refused. */
function useSubmit() {
  const [isBusy, setIsBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const submit = async (work: () => Promise<void>) => {
    if (isBusy) return;
    setIsBusy(true);
    setRefusal(null);
    try {
      await work();
    } catch (err) {
      caught('accounts.save', err);
      setRefusal(errorText(err));
    } finally {
      setIsBusy(false);
    }
  };
  return { isBusy, refusal, submit };
}

/** Name an account and its folder; signing in follows, once it is added. */
export function AddAccountDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (account: Account) => void;
}) {
  return (
    <Dialog size="md" onClose={onClose}>
      <AddAccount onAdded={onAdded} />
    </Dialog>
  );
}

function AddAccount({ onAdded }: { onAdded: (account: Account) => void }) {
  const close = useModalClose();
  const [name, setName] = useState('');
  /** As typed or picked; null while it follows the name. */
  const [typed, setTyped] = useState<string | null>(null);
  const folder = typed ?? suggestedFolder(slugify(name));
  const { isBusy, refusal, submit } = useSubmit();
  return (
    <Form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(async () => onAdded(await request('accounts:add', { name, folder })));
      }}
    >
      <DialogHeader title="Add a Claude account" />
      <DialogBody>
        <p className="type-body">
          It starts with its own settings, plugins, skills and memory, and your global CLAUDE.md
          doesn&apos;t load there. Each project asks for trust once.
        </p>
        <Field label="Name">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Work"
            maxLength={ACCOUNT_NAME_MAX}
            autoFocus
          />
        </Field>
        <Field
          label="Folder"
          hint="Where Claude Code keeps this account's sign-in, settings and conversations. Dash makes it if it isn't there, and uses one that is as it stands."
          note={refusal && <NoteLine tone="fail">{refusal}</NoteLine>}
        >
          <PathInput
            value={folder}
            onValueChange={setTyped}
            pickFolder={pickFolder}
            placeholder="~/.claude-work"
          />
        </Field>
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
  const [name, setName] = useState(account.name);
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
        <Field label="Name" note={refusal && <NoteLine tone="fail">{refusal}</NoteLine>}>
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
        title={`Sign in to ${account.name}`}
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
