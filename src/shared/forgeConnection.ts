import type { ConnectionNeeded, IpcErrorCode } from './types';

const NEEDED: Partial<Record<IpcErrorCode, ConnectionNeeded>> = {
  NOT_CONFIGURED: 'not-configured',
  UNAUTHORIZED: 'reconnect',
  GH_SIGNED_OUT: 'gh-signed-out',
  GH_MISSING: 'gh-missing',
  AZ_SIGNED_OUT: 'az-signed-out',
  AZ_MISSING: 'az-missing',
};

/** What the person can do about a failed PR lookup, by its IPC code: connect
 *  the project's Azure DevOps (`NOT_CONFIGURED`) or connect it again
 *  (`UNAUTHORIZED`), sign the GitHub CLI in (`GH_SIGNED_OUT`) or install it
 *  (`GH_MISSING`), the same of the Azure CLI (`AZ_SIGNED_OUT`, `AZ_MISSING`);
 *  null for any other failure. The one place main's review
 *  mode and the renderer's PR cache read it from. */
export function connectionNeededFor(code?: IpcErrorCode): ConnectionNeeded | null {
  return (code && NEEDED[code]) || null;
}
