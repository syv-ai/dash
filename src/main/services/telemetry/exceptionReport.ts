import * as path from 'path';
import type { BeforeSendFn } from 'posthog-node';
import type { ErrorParts } from '@shared/telemetry';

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
  /** The source around it, which posthog-node read from the frame's file. */
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
}

interface SentException {
  type?: string;
  value?: string;
  /** posthog-node's own: how it was captured, and which entry it is the cause of. */
  mechanism?: unknown;
  stacktrace?: { type?: string; frames?: Frame[] };
}

/**
 * The client's `before_send`: an `$exception` event with the properties in
 * `allowed` and no other, whatever posthog-node adds to one, and only the
 * frames in Dash's code, run from `appRoot`, or Node's, each rebuilt.
 */
export const exceptionFilter =
  (appRoot: string, allowed: ReadonlySet<string>): BeforeSendFn =>
  (event) => {
    if (event.event !== '$exception' || !event.properties) return event;
    const { $exception_list: list, ...rest } = event.properties as Record<string, unknown>;
    const properties = Object.fromEntries(Object.entries(rest).filter(([key]) => allowed.has(key)));
    if (Array.isArray(list)) {
      properties.$exception_list = list.map((e: SentException) => ownException(e, appRoot));
    }
    return { ...event, properties };
  };

function ownException(
  { type, value, mechanism, stacktrace }: SentException,
  appRoot: string,
): SentException {
  const sent = { type, value, mechanism };
  if (!stacktrace?.frames) return sent;
  const frames = stacktrace.frames.flatMap((frame) => ownFrame(frame, appRoot) ?? []);
  return { ...sent, stacktrace: { type: stacktrace.type, frames } };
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
  const source = { context_line, pre_context, post_context };
  return { platform, filename, function: functionName(frame), lineno, colno, in_app, ...source };
}

/** A frame's function, or posthog-node's `?` for none: it reads a file's path up
 *  to a ` (` in it (`C:\Program Files (x86)\…`) as the function's name. */
function functionName({ function: name = '?' }: Frame): string {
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
