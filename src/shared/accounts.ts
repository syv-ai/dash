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

export const ACCOUNT_NAME_MAX = 40;

/** The name the first account has until the person gives it one; no account can be given it. */
const UNNAMED = 'default';

export const isReservedName = (name: string): boolean => name.trim().toLowerCase() === UNNAMED;

/** Whether this is the first account, still with the name Dash made for it. */
export const isUnnamed = ({ id, name }: Pick<Account, 'id' | 'name'>): boolean =>
  id === DEFAULT_ACCOUNT_ID && isReservedName(name);

/**
 * An account as the interface names it. "Default" is a word for a rule there
 * (what holds where nothing is chosen), so the first account, still named so,
 * has another. One an earlier Dash let be added as "Default" keeps its name:
 * two would be called the same.
 */
export const accountName = (account: Pick<Account, 'id' | 'name'>): string =>
  isUnnamed(account) ? 'Main account' : account.name;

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

/** What a person gives as an account is added, by which a refusal says what it is about. */
export type AccountInput = 'name' | 'firstName' | 'folder';
