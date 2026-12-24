import { IpcError } from '@main/utils/errors';
import { AdoRequestError } from './adoApi';
import { AzSignedOutError, isAdoAuthRefusal } from './adoErrors';

/** Whether `gh` can act for the person (see `getGithubCliStatus`). */
export type GhCliStatus = 'signed-in' | 'signed-out' | 'missing' | 'unknown';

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
 *  another build's or machine's keychain, or none here now). Like a
 *  refused PAT, the connection is there and only its token needs entering
 *  again, so it is `UNAUTHORIZED`, which the renderer offers to reconnect. */
export class AdoTokenUnreadableError extends IpcError {
  constructor() {
    super("Dash can't read this project's saved Azure DevOps token", 'UNAUTHORIZED');
    this.name = 'AdoTokenUnreadableError';
  }
}

/** `err` as what the PR views offer a fix for when it is ADO refusing the
 *  credential: `AdoUnauthorizedError` for the saved PAT; `AzSignedOutError`
 *  for the Azure CLI's token refused outright (a login for another tenant or
 *  account, which `az login --tenant` or a PAT fixes), but not for a 403,
 *  which a signed-in person without access gets, and signing in again
 *  wouldn't fix; else as it is. */
export function adoAuthFailure(err: unknown): unknown {
  if (!(err instanceof AdoRequestError)) return err;
  if (isAdoAuthRefusal(err)) {
    if (err.auth === 'pat') return new AdoUnauthorizedError(err.message);
    if (err.status !== 403) return new AzSignedOutError(err.message);
  }
  // Out of reach, or refused for another reason: Azure DevOps' answer, not a
  // bug in Dash, so it is answered rather than reported as an exception.
  return new IpcError(err.message, 'REMOTE');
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

/** gh's first line of stderr when `err` is gh exiting non-zero (an exec
 *  error, whose `code` is the exit status), what a gh killed at its timeout
 *  or printing more than Dash reads means, else null. */
export function ghExitLine(err: unknown): string | null {
  const { code, stderr, killed } = (err ?? {}) as {
    code?: unknown;
    stderr?: unknown;
    killed?: unknown;
  };
  if (killed === true) return "GitHub didn't respond in time. Try again in a moment.";
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return 'GitHub answered with more than Dash reads.';
  if (typeof code !== 'number') return null;
  const line = typeof stderr === 'string' ? stderr.trim().split('\n')[0] : '';
  return line || `gh exited with status ${code}`;
}

/** gh's own refusal of a call (offline, no such repository) or its timeout as
 *  `REMOTE`, answered rather than reported: it is GitHub's answer, not a bug;
 *  anything else as it is. */
export function ghRefusal(err: unknown): unknown {
  const exit = ghExitLine(err);
  return exit === null ? err : new IpcError(exit, 'REMOTE');
}

/** `err` as why gh couldn't do a call, when its login check (asked only now that
 *  the call failed) says it has no login or isn't there; else `ghRefusal`. The
 *  check's exit status decides, never the call's error: one in a deleted
 *  checkout is ENOENT too, with gh installed. */
export async function githubCliFailure(
  err: unknown,
  cliStatus: () => Promise<GhCliStatus>,
): Promise<unknown> {
  const status = await cliStatus();
  if (status === 'signed-out') return new GithubSignedOutError();
  if (status === 'missing') return new GithubCliMissingError();
  return ghRefusal(err);
}
