import { IpcError } from '@main/utils/errors';
import {
  AdoRequestError,
  AzSignedOutError,
  isAdoAuthRefusal,
  type GhCliStatus,
} from '@main/services/forge';

/** An Azure DevOps project with no connection saved: its PRs need one. `NOT_CONFIGURED` over IPC, so the renderer can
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

/** The project's saved PAT is one this Dash can't decrypt (written under
 *  another build's or machine's keychain, D136, or none here now). Like a
 *  refused PAT, the connection is there and only its token needs entering
 *  again, so it is `UNAUTHORIZED`, which the renderer offers to reconnect. */
export class AdoTokenUnreadableError extends IpcError {
  constructor() {
    super("Dash can't read this project's saved Azure DevOps token", 'UNAUTHORIZED');
    this.name = 'AdoTokenUnreadableError';
  }
}

/** `err` as what the PR views offer a fix for when it is ADO refusing the
 *  credential: `AdoUnauthorizedError` for the saved PAT, `AzSignedOutError`
 *  for the Azure CLI's token (a login for another tenant or account, which
 *  `az login --tenant` or a PAT fixes); else as it is. */
export function adoAuthFailure(err: unknown): unknown {
  if (err instanceof AdoRequestError && isAdoAuthRefusal(err)) {
    return err.auth === 'az'
      ? new AzSignedOutError(err.message)
      : new AdoUnauthorizedError(err.message);
  }
  return err;
}

/** A GitHub read failed and the GitHub CLI has no login. `GH_SIGNED_OUT`
 *  over IPC, so the renderer can offer `gh auth login`. */
export class GithubSignedOutError extends IpcError {
  constructor() {
    super("The GitHub CLI isn't signed in (gh auth login)", 'GH_SIGNED_OUT');
    this.name = 'GithubSignedOutError';
  }
}

/** A GitHub read failed and the GitHub CLI isn't on Dash's PATH. `GH_MISSING`
 *  over IPC, so the renderer can offer to install it. */
export class GithubCliMissingError extends IpcError {
  constructor() {
    super("The GitHub CLI (gh) isn't installed", 'GH_MISSING');
    this.name = 'GithubCliMissingError';
  }
}

/** `err` as why gh couldn't read, when its login check (asked only now that
 *  a read failed) says it has no login or isn't there; else as it is. The
 *  check's exit status decides, never the read's error: a read in a deleted
 *  checkout is ENOENT too, with gh installed. */
export async function githubCliFailure(
  err: unknown,
  cliStatus: () => Promise<GhCliStatus>,
): Promise<unknown> {
  const status = await cliStatus();
  if (status === 'signed-out') return new GithubSignedOutError();
  if (status === 'missing') return new GithubCliMissingError();
  return err;
}
