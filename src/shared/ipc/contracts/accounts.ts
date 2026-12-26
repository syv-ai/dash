import { z } from 'zod';
import type { Account, AccountInput, AccountSignIn } from '../../accounts';
import type { IpcFailure } from '../../ipcResponse';
import { invoke, returns, type DomainContract } from './define';

const account = { id: z.string().min(1) };

/** The person's Claude accounts, a config folder of Claude Code's each. */
export const accountsContract = {
  /** The default account first. */
  'accounts:list': invoke([], returns<Account[]>()),
  /**
   * Add one on a folder, made if it isn't there; refused where another account
   * has it. `firstName` names the default account in the same step, while it
   * has no name of its own. A refusal says which input it is about.
   */
  'accounts:add': invoke(
    [z.object({ name: z.string(), folder: z.string(), firstName: z.string().optional() })],
    returns<Account, IpcFailure<'VALIDATION', { field: AccountInput } | undefined>>(),
  ),
  'accounts:rename': invoke([z.object({ ...account, name: z.string() })]),
  /** Forget one, its folder left on disk; refused while the app, a project or a task uses it. */
  'accounts:remove': invoke([z.object(account)]),
  /** How many open tasks are on each account, by its id; one with none is left out. */
  'accounts:countTasks': invoke([], returns<Record<string, number>>()),
  /** Show its folder in the system's file manager: main alone knows the default account's. */
  'accounts:showFolder': invoke([z.object(account)]),
  /** Who is signed in to it, asked of Claude Code each time. Settings alone shows it. */
  'accounts:readSignIn': invoke([z.object(account)], returns<AccountSignIn>()),
  /** Run Claude Code's own sign-in for it in the PTY `signInPtyId(id)`, which the window owns. */
  'accounts:startSignIn': invoke([z.object({ ...account, cols: z.number(), rows: z.number() })]),
} satisfies DomainContract<'accounts'>;
