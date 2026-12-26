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

/** Whether Claude Code is signed in to an account, and as whom where it says. */
export interface AccountSignIn {
  signedIn: boolean;
  email: string | null;
}
