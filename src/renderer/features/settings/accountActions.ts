import { accountName, type Account, type AccountSignIn } from '@shared/accounts';
import { slugify } from '@shared/slug';
import { confirm, createResource, ipc, request, toast } from '@renderer/platform';
import { tildePath } from '@renderer/lib';

/** Who is signed in to an account, by its id: asked again each time Settings shows it, and shown nowhere else. */
export const accountSignIn = createResource<string, AccountSignIn>({
  name: 'accountSignIn',
  key: (id) => id,
  fetch: (id) => request('accounts:readSignIn', { id }),
  staleMs: 0,
});

/** An account's folder as Settings names it. */
export const folderOf = ({ configDir }: Account): string =>
  configDir === null ? "Claude Code's own folder" : tildePath(configDir, ipc().getHomeDir());

/** The folder offered for a new account, beside Claude Code's own: by its number where its name has no letter a folder takes. */
export const suggestedFolder = (name: string, number: number): string =>
  name.trim() ? `~/.claude-${slugify(name) || number}` : '';

export async function showAccountFolder(account: Account): Promise<void> {
  try {
    await request('accounts:showFolder', { id: account.id });
  } catch (err) {
    toast.failure('The folder was not shown', err);
  }
}

/** Ask, then forget the account; one still in use says who uses it. */
export async function removeAccount(account: Account): Promise<void> {
  const name = accountName(account);
  const isSure = await confirm({
    title: `Remove ${name} from Dash?`,
    message: `${folderOf(account)} stays on disk, with its sign-in, settings and conversations. Add it again to go on with it.`,
    confirmLabel: 'Remove account',
  });
  if (!isSure) return;
  try {
    await request('accounts:remove', { id: account.id });
  } catch (err) {
    toast.failure(`${name} was not removed`, err);
  }
}
