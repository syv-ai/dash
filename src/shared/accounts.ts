/**
 * A Claude account: a name for one of Claude Code's config folders, which holds
 * its own sign-in, settings, sessions and memory. The first is Dash's own
 * environment's folder, under a fixed id: it is always there and has no
 * `configDir`, as writing that one out would move Claude Code's state file.
 */
export interface Account {
  id: string;
  name: string;
  /** The folder's full path; null for the default account. */
  configDir: string | null;
}

export const DEFAULT_ACCOUNT_ID = 'default';

/** The first account's name until the person gives it one. */
const DEFAULT_ACCOUNT_NAME = 'Default';

export const ACCOUNT_NAME_MAX = 40;

/**
 * An account's name as the interface shows it. The first one, not yet named, is
 * the "Main account": "default" is Dash's word for a rule, so it names none.
 */
export function accountName({ id, name }: Pick<Account, 'id' | 'name'>): string {
  return id === DEFAULT_ACCOUNT_ID && name === DEFAULT_ACCOUNT_NAME ? 'Main account' : name;
}

/** Several accounts in one line: "Personal, Work and Lab". */
export function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names.join();
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Whether Claude Code is signed in to an account, and as whom where it says. */
export interface AccountSignIn {
  signedIn: boolean;
  email: string | null;
}
