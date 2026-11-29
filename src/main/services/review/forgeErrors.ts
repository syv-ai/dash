import { IpcError } from '@main/utils/errors';
import { AdoRequestError, isAdoAuthRefusal } from '@main/services/forge';

/** An Azure DevOps project with no connection saved (or one this build can't
 *  decrypt): its PRs need one. `NOT_CONFIGURED` over IPC, so the renderer can
 *  offer to connect rather than show nothing. */
export class AdoNotConfiguredError extends IpcError {
  constructor() {
    super('Azure DevOps not configured', 'NOT_CONFIGURED');
    this.name = 'AdoNotConfiguredError';
  }
}

/** Azure DevOps refused the project's PAT (`isAdoAuthRefusal`: expired,
 *  revoked, or without access to the repository). `UNAUTHORIZED` over IPC, so the renderer can offer
 *  to reconnect; the message is `describeAdoFailure`'s. */
export class AdoUnauthorizedError extends IpcError {
  constructor(message: string) {
    super(message, 'UNAUTHORIZED');
    this.name = 'AdoUnauthorizedError';
  }
}

/** `err` as `AdoUnauthorizedError` when it is ADO refusing the PAT, else as it is. */
export function adoAuthFailure(err: unknown): unknown {
  if (err instanceof AdoRequestError && isAdoAuthRefusal(err)) {
    return new AdoUnauthorizedError(err.message);
  }
  return err;
}
