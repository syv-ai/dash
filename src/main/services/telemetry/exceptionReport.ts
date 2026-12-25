import * as path from 'path';
import type { BeforeSendFn } from 'posthog-node';
import { ERROR_CODE, ERROR_NAME, GH_VERSION, type ErrorParts } from '@shared/telemetry';
import { rendererChunkId } from './rendererChunkId';
import { EXCEPTION_PROPERTIES, isTelemetryEventName, propertiesOf } from './telemetryEvent';

/** Where an error was caught, in the words of Dash's code. */
export interface ExceptionContext {
  /** A name written in the code (`hookServer.callback`, `ipc`, `renderer:toast`). */
  source: string;
  /** The IPC channel's report key (`ipc/reportKey.ts`). */
  channel?: string;
  severity?: 'error';
}

const SOURCE = /^[A-Za-z][\w.:#-]{0,63}$/;

/** `source` as it is sent: `unnamed` for anything that isn't shaped as a name in the code. */
export function sourceName(source: string): string {
  return SOURCE.test(source) ? source : 'unnamed';
}

/** What stands where an error's message would: where it was caught, and its code. */
export function reportValue({ source, channel }: ExceptionContext, code?: string): string {
  return [source, channel, code].filter(Boolean).join(' ');
}

/** The version of the `gh` an error, or a cause of it, is about. */
export function ghVersionOf({ ghVersion, cause }: ErrorParts): string | undefined {
  return ghVersion ?? (cause && ghVersionOf(cause));
}

/** The error posthog-node is given: made of `parts` alone, with `value` for its message. */
export function sentError(parts: ErrorParts, value: string): Error {
  const sent = new Error(value);
  sent.name = parts.name;
  // Never empty: posthog-node would send its own stack instead.
  sent.stack = [parts.name, ...parts.frames].join('\n');
  if (!parts.cause) return sent;
  const cause = sentError(parts.cause, ['cause', parts.cause.code].filter(Boolean).join(' '));
  return Object.assign(sent, { cause });
}

/** What Dash sends of a frame posthog-node parsed. */
interface Frame {
  platform?: string;
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
  /** What PostHog finds the file's source map by. */
  chunk_id?: string;
  /** The source around it, which posthog-node read from the frame's file. */
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
}

interface SentException {
  type?: string;
  value?: string;
  /** posthog-node's own: how it was captured, and which entry it is the cause of. */
  mechanism?: Record<string, unknown>;
  stacktrace?: { type?: string; frames?: Frame[] };
}

/**
 * The client's `before_send`, the last word on what leaves: the events Dash
 * names, with the properties it names, whatever posthog-node adds. An
 * `$exception` passes only as `captureReport` made it, as one posthog-node
 * caught by itself holds the error's message, and its frames are rebuilt.
 */
export const beforeSend =
  (appRoot: string): BeforeSendFn =>
  (event) => {
    const { properties = {} } = event;
    const named = (allowed: ReadonlySet<string>) =>
      Object.fromEntries(Object.entries(properties).filter(([key]) => allowed.has(key)));
    if (event.event !== '$exception') {
      if (!isTelemetryEventName(event.event)) return null;
      return { ...event, properties: named(propertiesOf(event.event)) };
    }
    const errors = properties.$exception_list as SentException[];
    if (!isDashReport(properties, errors)) return null;
    const list = errors.map((e) => ownException(e, appRoot));
    return { ...event, properties: { ...named(EXCEPTION_PROPERTIES), $exception_list: list } };
  };

const CAUSE_VALUE = /^cause(?: (\S+))?$/;

/** Whether each error's class and words, and gh's version, are ones `captureReport` and `sentError` build. */
function isDashReport(
  { source, channel, error_code: code, gh_version: ghVersion }: Record<string, unknown>,
  errors: SentException[],
): boolean {
  if (typeof source !== 'string' || source !== sourceName(source)) return false;
  if (ghVersion !== undefined && !(typeof ghVersion === 'string' && GH_VERSION.test(ghVersion))) {
    return false;
  }
  const value = [source, channel, code].filter(Boolean).join(' ');
  return errors.every((e, i) => {
    if (typeof e.type !== 'string' || !ERROR_NAME.test(e.type)) return false;
    if (i === 0) return e.value === value;
    const cause = CAUSE_VALUE.exec(String(e.value));
    return cause !== null && (cause[1] === undefined || ERROR_CODE.test(cause[1]));
  });
}

function ownException(
  { type, value, mechanism, stacktrace }: SentException,
  appRoot: string,
): SentException {
  const sent = { type, value, mechanism: ownMechanism(mechanism) };
  if (!stacktrace?.frames) return sent;
  const frames = stacktrace.frames.flatMap((frame) => ownFrame(frame, appRoot) ?? []);
  return { ...sent, stacktrace: { type: stacktrace.type, frames } };
}

/** The flags, ids and fixed words posthog-node puts there, and nothing it may add. */
function ownMechanism(mechanism: SentException['mechanism'] = {}): SentException['mechanism'] {
  const { type, handled, synthetic, source, exception_id, parent_id } = mechanism;
  return { type, handled, synthetic, source, exception_id, parent_id };
}

/**
 * A frame of Dash's code or of Node's, built from the fields named here alone;
 * null for any other. posthog-node writes a file's folders relative to the
 * working directory in `filename` and as dotted words in `module`, and attaches
 * the source around each frame whose file it can read, the person's included.
 */
function ownFrame(frame: Frame, appRoot: string): Frame | null {
  const filename = ownFile(frame.filename ?? '', appRoot);
  if (!filename) return null;
  const { platform, lineno, colno, in_app, context_line, pre_context, post_context } = frame;
  const place = { platform, filename, function: functionName(frame), lineno, colno, in_app };
  const chunk_id = rendererChunkId(filename, appRoot);
  return { ...place, chunk_id, context_line, pre_context, post_context };
}

/** A frame's function, or posthog-node's `?` for none: it reads a file's path up
 *  to a ` (` in it (`C:\Program Files (x86)\…`) as the function's name. Without
 *  V8's ` [as …]`, the key it was called by, which can be data. */
function functionName({ function: called = '?' }: Frame): string {
  const name = called.replace(/ \[as .*$/, '');
  return /^[\w$.<>[\] #]{1,100}$/.test(name) ? name : '?';
}

/** A file in Dash's build or its dependencies, from the folder both are in. */
const MODULE_PATH = /^(?:dist|node_modules)\/[\w@.+/-]+$/;

/**
 * A frame's file as it is sent (`app:/<module path>`, without where the app is
 * installed) when it is in Dash's packaged bundle, or main's in a dev run: in
 * the checkout's build and dependencies (not all of the checkout, as its task
 * worktrees are in it); one of Node's and Electron's own as it is. Null for any
 * other, a dev run's renderer frames included: Vite serves those, so they name
 * an address and no file in the checkout.
 */
function ownFile(filename: string, appRoot: string): string | null {
  if (/^node:[\w./-]+$/.test(filename)) return filename;
  const bundled = filename.split(/(?<![^\\/])app\.asar(?:\.unpacked)?[\\/]+/);
  // posthog-node makes a frame's path relative to the working directory.
  const file =
    bundled.length > 1 ? bundled.at(-1)! : path.relative(appRoot, path.resolve(filename));
  const module = file.replace(/\\/g, '/');
  return MODULE_PATH.test(module) ? `app:/${module}` : null;
}
