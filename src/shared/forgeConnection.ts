import type { ConnectionNeeded, IpcErrorCode } from './types';

/** What the person can do about a failed PR lookup, by its IPC code: connect
 *  the project's forge (`NOT_CONFIGURED`) or connect it again
 *  (`UNAUTHORIZED`); null for any other failure. The one place main's review
 *  mode and the renderer's PR cache read it from. */
export function connectionNeededFor(code?: IpcErrorCode): ConnectionNeeded | null {
  if (code === 'NOT_CONFIGURED') return 'not-configured';
  if (code === 'UNAUTHORIZED') return 'reconnect';
  return null;
}
