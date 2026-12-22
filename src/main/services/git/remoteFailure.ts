import type { FixPage } from '@shared/fixPages';
import { IpcError } from '@main/utils/errors';
import { trim } from '@shared/trimChars';
import { gitStderr, gitWords } from './gitStderr';

/** Why git couldn't reach or use a remote, as far as its stderr tells. */
export type RemoteFailureKind =
  | 'ssh-key-expired'
  | 'ssh-denied'
  | 'https-auth'
  | 'no-access'
  | 'not-found'
  | 'rejected'
  | 'no-upstream'
  | 'timeout'
  | 'network'
  | 'other';

/** A failed remote operation in plain words: what went wrong and what to do. */
export interface RemoteFailure {
  kind: RemoteFailureKind;
  /** One line, no credentials. Text from the server is attributed and never a link. */
  message: string;
  /** Dash's page for the fix, never a URL from git's text. */
  link?: FixPage;
}

/** What Dash knows of the failed run: the remote's URL (for its host, user and
 *  port) and what was tried (for the access wording). */
export interface RemoteContext {
  remote?: string;
  op?: 'fetch' | 'push' | 'clone';
}

/** Azure DevOps' page for an expired SSH key, the one its own refusal names. */
const ADO_EXPIRED_KEY_PAGE: FixPage = 'https://aka.ms/ado-ssh-public-key-expired';

/** Lines that say nothing of the cause: git's under any remote failure, and the
 *  message of a run whose git printed none. */
const BOILERPLATE =
  /^(Command failed: |git [\w-]+ failed \(exit \d+\)$|hint: |Please make sure you have the correct access rights|and the repository exists|(fatal: )?Could not read from remote repository)/i;

/** A query parameter that may carry a secret: a token, a signature, a key. */
const SECRET_PARAM =
  /([?&][\w.-]*(?:token|sig|signature|secret|password|passwd|key|auth|credential)[\w.-]*=)[^&\s'"#]*/gi;

/**
 * `text` with the credentials of every URL in it masked: a URL's user info up
 * to the last `@` before its host (an unencoded `@` in a password included),
 * an scp-style `user@host:` the same way, and a token-like query parameter's
 * value.
 */
export function maskCredentials(text: string): string {
  return text
    .replace(/(?<!\w)(\w+:\/\/)[^\s/]*@/g, '$1***@')
    .replace(/(^|[\s'"(])[^\s@'"(/]+@([\w.-]+):/g, '$1***@$2:')
    .replace(SECRET_PARAM, '$1***');
}

interface RemoteParts {
  host: string;
  user?: string;
  port?: string;
  /** `owner/repo`: no query or fragment, `.git` dropped. */
  repo?: string;
}

/** A remote URL's parts: `scheme://[user@]host[:port]/path` or scp-style `user@host:path`. */
function parseRemote(url: string): RemoteParts | null {
  const full = /^(\w+):\/\/(?:([^\s/]*)@)?([\w.-]+)(?::(\d+))?(?:\/([^\s]*))?$/.exec(url);
  const scp = full ? null : /^(?:([\w.-]+)@)?([\w.-]+):(?!\/\/)([^\s]*)$/.exec(url);
  // A query or fragment may carry a token: the path ends before either.
  const repo = (path: string | undefined) => {
    if (path === undefined) return undefined;
    const bare = trim(path.split(/[?#]/, 1)[0]!.replace(/\.git\/?$/, ''), '/');
    return bare.replace(/^v3\//, '') || undefined;
  };
  if (full) {
    const ssh = full[1] === 'ssh';
    return {
      host: full[3]!,
      // An https URL's user info may be a token: only an ssh one names a
      // login, and only its part before any `:password`.
      user: ssh ? full[2]?.split(':')[0] || undefined : undefined,
      port: ssh ? full[4] : undefined,
      repo: repo(full[5]),
    };
  }
  return scp ? { host: scp[2]!, user: scp[1], repo: repo(scp[3]) } : null;
}

/** The remote git talked to, from Dash's URL for it, else from git's words. */
function remoteIn(stderr: string, remote: string | undefined): RemoteParts | null {
  const given = remote ? parseRemote(remote.trim()) : null;
  if (given) return given;
  // The URL git names as the remote: quoted in a failure, after `To` on a push.
  const quoted = (/'(\w+:\/\/[^'\s]+)'/.exec(stderr) ?? /^To (\w+:\/\/\S+)/m.exec(stderr))?.[1];
  if (quoted) return parseRemote(quoted);
  const named =
    /(?:connect to host|resolve hostname|resolve host:)\s*([\w.-]+)/i.exec(stderr)?.[1] ?? null;
  if (named) return { host: named };
  const scp = /^([\w.-]+)@([\w.-]+):/m.exec(stderr);
  return scp ? { host: scp[2]!, user: scp[1] } : null;
}

/**
 * The line of git's stderr that says why: the first `remote:`, `fatal:`,
 * `error:` or `ssh:` line, or a push's `! [...]` ref, past git's boilerplate
 * (else the first line left), prefixes dropped, spaces collapsed, credentials
 * masked. A `remote:` line is the server's words, so it says whose.
 */
function reasonLine(stderr: string, where: string): string | null {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !BOILERPLATE.test(l) && !/^remote:\s*$/.test(l));
  const { text: said, reason } = gitWords(lines.join('\n'), /^(remote|fatal|error|ssh):|^! /i);
  const line = reason ?? said.split('\n', 1)[0];
  if (!line) return null;
  const server = /^remote:/i.test(line);
  const text = maskCredentials(
    line.replace(/^remote:\s*(error:\s*)?|^(fatal|error):\s*/i, '').replace(/\s+/g, ' '),
  );
  return server ? `${where} says: ${text}` : text;
}

/** The first `remote:` line, attributed; empty when the server said nothing. */
function serverLine(stderr: string, where: string): string {
  const line = stderr
    .split('\n')
    .map((l) => l.trim())
    .find((l) => /^remote:\s*\S/i.test(l));
  return line ? ` ${reasonLine(line, where)}` : '';
}

/** `ssh -T` against the remote, with its own user and port where Dash knows them. */
const sshCheck = ({ host, user, port }: RemoteParts) =>
  `ssh -T ${port ? `-p ${port} ` : ''}${user ?? 'git'}@${host}`;

/**
 * What a failed git run against a remote (fetch, push, clone) means, with the
 * next step: a git something else stopped, an expired Azure DevOps SSH key,
 * SSH or HTTPS sign-in refused, no access, the repository missing, a push
 * behind or without an upstream, a timeout, the network; else git's own line.
 * Null for no error or a git that said nothing.
 */
export function remoteFailure(err: unknown, ctx: RemoteContext = {}): RemoteFailure | null {
  if (!err) return null;
  if (err instanceof RemoteError) return err.failure;
  const stderr = gitStderr(err);
  const { killed, signal } = err as { killed?: unknown; signal?: unknown };
  // Whatever a stopped git had printed is progress, not why it stopped.
  if (signal && !killed) return { kind: 'other', message: `Git was stopped (${signal}).` };
  const parts = remoteIn(stderr, ctx.remote);
  const where = parts?.host ?? 'the remote';
  if (/your SSH key has expired/i.test(stderr)) {
    return {
      kind: 'ssh-key-expired',
      message:
        'Your Azure DevOps SSH key has expired. Add a new one in Azure DevOps → User settings → SSH public keys.',
      ...(stderr.includes(ADO_EXPIRED_KEY_PAGE) ? { link: ADO_EXPIRED_KEY_PAGE } : {}),
    };
  }
  if (/Permission denied \([^)]*publickey[^)]*\)|Public key authentication failed/i.test(stderr)) {
    return {
      kind: 'ssh-denied',
      message: `Git couldn't sign in to ${where} over SSH. Check that your SSH key is added there and loaded${parts ? ` (${sshCheck(parts)})` : ''}.`,
    };
  }
  if (killed || /timed out/i.test(stderr)) {
    return { kind: 'timeout', message: `Git took too long talking to ${where}.` };
  }
  if (/returned error: 403|HTTP 403|Permission to \S+ denied/i.test(stderr)) {
    const repo = parts?.repo ?? /Permission to (\S+?)(?:\.git)? denied/i.exec(stderr)?.[1];
    const target = repo ? `${where}/${repo}` : where;
    return {
      kind: 'no-access',
      message: `Your account can't ${ctx.op === 'push' ? 'push to' : 'read'} ${target}.${serverLine(stderr, where)}`,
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
    /Authentication failed|could not read (Username|Password)|returned error: 401|HTTP 401|Invalid username or password/i.test(
      stderr,
    )
  ) {
    return {
      kind: 'https-auth',
      message: `Git couldn't sign in to ${where}. Sign in with your Git credential manager.`,
    };
  }
  if (/\((fetch first|non-fast-forward)\)|Updates were rejected because/i.test(stderr)) {
    return {
      kind: 'rejected',
      message: "The remote branch has commits you don't; update the branch first.",
    };
  }
  const upstream = /The current branch (\S+) has no upstream branch/i.exec(stderr);
  if (upstream) {
    return {
      kind: 'no-upstream',
      message: `${upstream[1]} isn't on the remote yet; push it once with git push -u origin ${upstream[1]}.`,
    };
  }
  if (
    /Could not resolve host|Connection refused|Network is unreachable|Could not connect to server|Connection reset|Connection closed by/i.test(
      stderr,
    )
  ) {
    return {
      kind: 'network',
      message: `Git couldn't reach ${where}. Check your network connection.`,
    };
  }
  const line = reasonLine(stderr, where);
  return line ? { kind: 'other', message: line } : null;
}

/** `err` with every message and stream on it masked: a `cause` may be logged or reported. */
function maskedCause(err: unknown): unknown {
  if (!(err instanceof Error)) return typeof err === 'string' ? maskCredentials(err) : err;
  const copy = new Error(maskCredentials(err.message));
  copy.name = err.name;
  copy.stack = err.stack && maskCredentials(err.stack);
  const { cmd, stderr, stdout } = err as { cmd?: unknown; stderr?: unknown; stdout?: unknown };
  return Object.assign(copy, {
    ...(typeof cmd === 'string' ? { cmd: maskCredentials(cmd) } : {}),
    ...(typeof stderr === 'string' ? { stderr: maskCredentials(stderr) } : {}),
    ...(typeof stdout === 'string' ? { stdout: maskCredentials(stdout) } : {}),
  });
}

/**
 * A failed remote operation, an expected answer (code `REMOTE`, so `handle`
 * reports no exception): its message says what was tried and why, its `link`
 * is Dash's page for the fix, and its `cause` is git's error with credentials
 * masked.
 */
export class RemoteError extends IpcError {
  readonly failure: RemoteFailure | null;

  constructor(message: string, failure: RemoteFailure | null, cause?: unknown) {
    super(message, 'REMOTE', { link: failure?.link });
    this.name = 'RemoteError';
    this.failure = failure;
    if (cause !== undefined) (this as Error & { cause?: unknown }).cause = maskedCause(cause);
  }

  /** "`what`: why", from git's error `err`. */
  static of(what: string, err: unknown, ctx: RemoteContext = {}): RemoteError {
    const failure = remoteFailure(err, ctx);
    return new RemoteError(failure ? `${what}: ${failure.message}` : what, failure, err);
  }
}
