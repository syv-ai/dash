/**
 * What a catch that does not rethrow calls. No imports: every layer of both
 * processes may use it, Dash's git process included.
 */

/** A refusal, or a state of the world, known to the code that throws it: no
 *  error report, unless the `cause` it was made of is a fault. */
export class ExpectedError extends Error {
  declare readonly cause?: unknown;

  constructor(message?: string, { cause }: { cause?: unknown } = {}) {
    super(message);
    if (cause !== undefined) this.cause = cause;
  }
}

/** Takes a fault: `where` in the code it was caught, and the error. */
export type FaultSink = (where: string, error: unknown) => void;

let sink: FaultSink | null = null;

/** Set once per process, by its boot; without one a fault is only logged. */
export function setFaultSink(next: FaultSink | null): void {
  sink = next;
}

/** How many errors deep a chain of causes is followed: it can lead back to itself. */
const MAX_DEPTH = 8;

/**
 * The errors a process has reported. An error caught, then wrapped as another's
 * `cause` or thrown on, comes by again at the next catch, and is one fault: so
 * one is taken with its whole chain, and not again with any part of it.
 */
export class TakenErrors {
  private readonly taken = new WeakSet<object>();

  /** Takes `error`; false when it, or a cause of it, was taken before. */
  take(error: unknown): boolean {
    const chain: object[] = [];
    for (let at = error; typeof at === 'object' && at !== null && chain.length < MAX_DEPTH; ) {
      chain.push(at);
      at = (at as { cause?: unknown }).cause;
    }
    const isNew = !chain.some((one) => this.taken.has(one));
    for (const one of chain) this.taken.add(one);
    return isNew;
  }
}

/** The system's codes for what isn't there, or can't be reached. Any other
 *  (`EPERM`, `EBUSY`, `ENAMETOOLONG`…) says Dash couldn't do what it set out to. */
const ABSENT_OR_OFFLINE: ReadonlySet<unknown> = new Set([
  'ENOENT',
  'ENOTDIR',
  'ESRCH',
  'EPIPE',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETDOWN',
  'EADDRNOTAVAIL',
  // Node's `fetch`: a host too slow, or one that hung up.
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  // A certificate the machine doesn't trust: a company's proxy, a captive portal, a clock set wrong.
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** Whether an error says its caller gave up on the call (Monaco's is `Canceled`). */
export function isAborted(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, code } = error as Record<string, unknown>;
  return name === 'AbortError' || name === 'Canceled' || code === 'ABORT_ERR';
}

/**
 * Whether an error is an answer rather than a fault in Dash: its class says so
 * (`ExpectedError`, as far as its cause does), its caller gave up, a program
 * Dash ran failed, something is absent or offline, or text from outside did not
 * parse. The one place that decides it: a catch never tests an error to choose
 * whether to report it.
 */
export function isExpected(error: unknown, depth = 1): boolean {
  if (depth > MAX_DEPTH) return false;
  if (error instanceof SyntaxError || error instanceof URIError || isAborted(error)) return true;
  if (typeof error !== 'object' || error === null) return false;
  // What `AbortSignal.timeout` ends a call with.
  if ((error as { name?: unknown }).name === 'TimeoutError') return true;
  const { code, killed, signal, cmd, cause } = error as Record<string, unknown>;
  if (error instanceof ExpectedError) return cause === undefined || isExpected(cause, depth + 1);
  // `fetch` says it couldn't reach a host with a TypeError, the reason its cause.
  if (error instanceof TypeError && cause !== undefined) return isExpected(cause, depth + 1);
  return (
    code === 'ERR_INVALID_URL' ||
    ABSENT_OR_OFFLINE.has(code) ||
    // A child process's exit code. Its own property: a DOMException (a full
    // localStorage) inherits a number under the same name.
    (typeof code === 'number' && Object.prototype.hasOwnProperty.call(error, 'code')) ||
    killed === true ||
    (typeof signal === 'string' && typeof cmd === 'string')
  );
}

/**
 * Handles a caught error: a fault is logged and sent to the sink, an expected
 * one is logged only when there is a `note`. `where` is a name written in the
 * code (`hookServer.callback`) and is sent; `note` and the error's text stay
 * in the local log, so a note may name a task or a path.
 */
export function caught(where: string, error: unknown, note = ''): void {
  const line = `[${where}] ${note}`.trimEnd();
  if (isExpected(error)) {
    if (note) console.warn(line, error);
    return;
  }
  console.error(`[fault] ${line}`, error);
  sink?.(where, error);
}

/** `caught` for each part that `Promise.allSettled` answers as rejected. */
export function caughtParts(where: string, parts: readonly PromiseSettledResult<unknown>[]): void {
  for (const part of parts) if (part.status === 'rejected') caught(where, part.reason);
}

/** `caught` for a promise that goes on with `instead`: `.catch(caughtAs('demo.read', null))`. */
export const caughtAs =
  <T>(where: string, instead: T) =>
  (error: unknown): T => {
    caught(where, error);
    return instead;
  };
