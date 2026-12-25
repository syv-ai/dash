import type { FixPage } from '@shared/fixPages';
import type { IpcErrorCode, IpcFailure } from '@shared/ipcResponse';
// Relative: the git host process (services/git/gitRun.ts) loads this file, and
// main's path aliases are installed only in main.
// eslint-disable-next-line imports/through-alias
import { ExpectedError } from '../../shared/caught';

/**
 * A known refusal, answered to the renderer as an `IpcFailure` with its code
 * (and `data`, for a channel whose coded failure carries some) rather than
 * reported as an exception. One made of another error takes it as `cause`,
 * which is reported when it is a fault.
 */
export class IpcError extends ExpectedError {
  readonly code: IpcErrorCode;
  /** Dash's page for the fix (see `IpcFailure.link`). */
  readonly link?: FixPage;
  /** What the channel's coded failure carries (see `IpcResponse`'s `Coded`). */
  readonly data?: unknown;

  constructor(
    message: string,
    code: IpcErrorCode,
    extra: { link?: FixPage; data?: unknown; cause?: unknown } = {},
  ) {
    super(message, extra);
    this.name = 'IpcError';
    this.code = code;
    if (extra.link) this.link = extra.link;
    if (extra.data !== undefined) this.data = extra.data;
  }
}

/**
 * A command that ran and failed, its message the program's own words, or
 * Dash's for them.
 */
export class CommandError extends ExpectedError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CommandError';
  }
}

/**
 * The failure `handle` answers for a caught error: an `IpcError`'s code, link
 * and data, or `UNKNOWN`. The message is the Error's `.message` (or the
 * stringified value), with no `Error:` prefix.
 */
export function errorResponse(error: unknown): IpcFailure & { data?: unknown } {
  const message = error instanceof Error ? error.message : String(error);
  if (!(error instanceof IpcError)) return { success: false, error: message, code: 'UNKNOWN' };
  return {
    success: false,
    error: message,
    code: error.code,
    ...(error.link ? { link: error.link } : {}),
    ...(error.data !== undefined ? { data: error.data } : {}),
  };
}
