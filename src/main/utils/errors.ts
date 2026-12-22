import type { FixPage } from '@shared/fixPages';
import type { IpcErrorCode, IpcFailure } from '@shared/ipcResponse';

/**
 * A known refusal, answered to the renderer as an `IpcFailure` with its code
 * (and `data`, for a channel whose coded failure carries some) rather than
 * reported as an exception.
 */
export class IpcError extends Error {
  readonly code: IpcErrorCode;
  /** Dash's page for the fix (see `IpcFailure.link`). */
  readonly link?: FixPage;
  /** What the channel's coded failure carries (see `IpcResponse`'s `Coded`). */
  readonly data?: unknown;

  constructor(message: string, code: IpcErrorCode, extra: { link?: FixPage; data?: unknown } = {}) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
    if (extra.link) this.link = extra.link;
    if (extra.data !== undefined) this.data = extra.data;
  }
}

/**
 * A command that ran and failed, its message the program's own words, or
 * Dash's for them. Either can name the person's branches, repositories and
 * files, so telemetry sends none of it and knows this error by its `name`.
 */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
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
