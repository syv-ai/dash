/**
 * What a catch that does not rethrow calls. No imports: every layer of both
 * processes may use it, Dash's git process included.
 */

/** A refusal, or a state of the world, known to the code that throws it: never an error report. */
export class ExpectedError extends Error {}

/** Takes a fault: `where` in the code it was caught, and the error. */
export type FaultSink = (where: string, error: unknown) => void;

let sink: FaultSink | null = null;

/** Set once per process, by its boot; without one a fault is only logged. */
export function setFaultSink(next: FaultSink | null): void {
  sink = next;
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
]);

/**
 * Whether an error is an answer rather than a fault in Dash: its class says so
 * (`ExpectedError`), its caller gave up, a program Dash ran failed, something
 * is absent or offline, or text from outside did not parse. The one place that
 * decides it: a catch never tests an error to choose whether to report it.
 */
export function isExpected(error: unknown): boolean {
  if (error instanceof ExpectedError || error instanceof SyntaxError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const { name, code, killed, signal, cmd } = error as Record<string, unknown>;
  return (
    name === 'AbortError' ||
    code === 'ABORT_ERR' ||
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
