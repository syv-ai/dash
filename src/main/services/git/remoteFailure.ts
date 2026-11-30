import { gitStderr } from './gitStderr';

/** Why git couldn't reach or use a remote, as far as its stderr tells. */
export type RemoteFailureKind =
  | 'ssh-key-expired'
  | 'ssh-denied'
  | 'https-auth'
  | 'not-found'
  | 'network'
  | 'other';

/** A failed remote operation in plain words: what went wrong and what to do. */
export interface RemoteFailure {
  kind: RemoteFailureKind;
  /** One line, no credentials; a link git gave for the fix stays in it. */
  message: string;
}

/** Lines git adds under any remote failure, which say nothing of the cause. */
const BOILERPLATE =
  /^(Command failed: |hint: |Please make sure you have the correct access rights|and the repository exists|(fatal: )?Could not read from remote repository)/i;

const maskUserInfo = (text: string) => text.replace(/(\w+:\/\/)[^/\s@]+@/g, '$1***@');

/**
 * The line of git's stderr that says why: the first `remote:`, `fatal:`,
 * `error:` or `ssh:` line, or a push's `! [rejected]` ref, past git's
 * boilerplate (else the first line left), prefix dropped, spaces collapsed,
 * any URL's user info masked; null when git said nothing.
 */
function reasonLine(stderr: string): string | null {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !BOILERPLATE.test(l) && !/^remote:\s*$/.test(l));
  const line = lines.find((l) => /^(remote|fatal|error|ssh):|^! /i.test(l)) ?? lines[0];
  return line
    ? maskUserInfo(line.replace(/^(remote|fatal|error):\s*/i, '').replace(/\s+/g, ' '))
    : null;
}

/** The host git names: the quoted remote URL's (a `remote:` line may link
 *  to docs elsewhere), an ssh endpoint's, the unresolved one, else any URL's. */
function hostIn(text: string): string | null {
  const m =
    /'\w+:\/\/(?:[^/\s@']+@)?([\w.-]+)/.exec(text) ??
    /(?:connect to host|resolve hostname|resolve host:)\s*([\w.-]+)/i.exec(text) ??
    /^[\w.-]+@([\w.-]+):/m.exec(text) ??
    /\w+:\/\/(?:[^/\s@]+@)?([\w.-]+)/.exec(text);
  return m?.[1] ?? null;
}

const EXPIRED_KEY_LINK = /https:\/\/aka\.ms\/ado-ssh-public-key-expired\b/;

/**
 * What a failed git run against a remote (fetch, push, ls-remote) means, with
 * the next step: an expired Azure DevOps SSH key, SSH or HTTPS sign-in
 * refused, the repository missing, the network; else git's own line. The
 * host comes from `remote` (the URL git was given) or from git's words.
 * Null for no error or a git that said nothing.
 */
export function remoteFailure(err: unknown, remote?: string): RemoteFailure | null {
  if (!err) return null;
  if (err instanceof RemoteError) return err.failure;
  const stderr = gitStderr(err);
  const killed = typeof err === 'object' && 'killed' in err && !!err.killed;
  const host = hostIn(remote ?? '') ?? hostIn(stderr);
  const where = host ?? 'the remote';
  if (/your SSH key has expired/i.test(stderr)) {
    const link = EXPIRED_KEY_LINK.exec(stderr)?.[0];
    return {
      kind: 'ssh-key-expired',
      message: `Your Azure DevOps SSH key has expired. Add a new one in Azure DevOps → User settings → SSH public keys${link ? `: ${link}` : '.'}`,
    };
  }
  if (/Permission denied \(publickey|Public key authentication failed/i.test(stderr)) {
    return {
      kind: 'ssh-denied',
      message: `Git couldn't sign in to ${where} over SSH. Check that your SSH key is added there and loaded${host ? ` (ssh -T git@${host})` : ''}.`,
    };
  }
  if (
    /Repository not found|repository '[^']*' not found|TF401019|does not exist or you do not have permission/i.test(
      stderr,
    )
  ) {
    return {
      kind: 'not-found',
      message: `Git can't find the repository on ${where}, or your account has no access to it.`,
    };
  }
  if (
    /Authentication failed|could not read (Username|Password)|returned error: 40[13]|HTTP 40[13]|Invalid username or password/i.test(
      stderr,
    )
  ) {
    return {
      kind: 'https-auth',
      message: `Git couldn't sign in to ${where}. Sign in with your Git credential manager.`,
    };
  }
  if (
    killed ||
    /Could not resolve host|timed out|Connection refused|Network is unreachable|Could not connect to server|Connection reset|Connection closed by/i.test(
      stderr,
    )
  ) {
    return {
      kind: 'network',
      message: `Git couldn't reach ${where}. Check your network connection.`,
    };
  }
  const line = reasonLine(stderr);
  return line ? { kind: 'other', message: line } : null;
}

/** A failed remote operation: `what` was tried, and `failure` says why, on
 *  one line; the git error is its `cause`. */
export class RemoteError extends Error {
  readonly failure: RemoteFailure | null;
  constructor(what: string, err: unknown, remote?: string) {
    const failure = remoteFailure(err, remote);
    super(failure ? `${what}: ${failure.message}` : what);
    this.failure = failure;
    (this as Error & { cause?: unknown }).cause = err;
  }
}
