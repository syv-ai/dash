import type { IpcMain } from 'electron';

export interface IpcFailureSink {
  /** A handler answered `{ success: false, code }`. */
  failure(channel: string, code: string): void;
  /** A handler threw: the renderer gets a rejected invoke, or `handle`'s failure answer. */
  exception(error: unknown, channel: string): void;
}

/** Channels left alone: telemetry's own, so a failing report can't report itself. */
const UNWATCHED = /^telemetry:/;

/** The installed sink's exception report; before install, stderr. */
let reportException: IpcFailureSink['exception'] = (error, channel) =>
  console.error(`[ipc] ${channel} threw:`, error);

/**
 * Report a throw that `handle` answered instead of letting it reject, so it
 * reaches the exception sink with its stack as a rejected invoke does.
 */
export function reportIpcException(error: unknown, channel: string): void {
  if (!UNWATCHED.test(channel)) reportException(error, channel);
}

/**
 * Decorate `ipc.handle` so every handler registered after this call reports
 * its failures: an `IpcResponse` with `success: false` by channel and error
 * code (git, forge, PTY and session failures all come back this way), a throw
 * as an exception (and `reportIpcException`'s, for a throw `handle` answered).
 * The handler's result and errors pass through unchanged.
 * Call once, before the handlers register (ipc/index.ts).
 */
export function instrumentIpcHandlers(ipc: Pick<IpcMain, 'handle'>, sink: IpcFailureSink): void {
  reportException = (error, channel) => sink.exception(error, channel);
  const handle = ipc.handle.bind(ipc);
  ipc.handle = (channel, listener) => {
    if (UNWATCHED.test(channel)) return handle(channel, listener);
    return handle(channel, async (event, ...args) => {
      let result: unknown;
      try {
        result = await listener(event, ...args);
      } catch (err) {
        sink.exception(err, channel);
        throw err;
      }
      if (isFailure(result)) sink.failure(channel, result.code ?? 'UNKNOWN');
      return result;
    });
  };
}

function isFailure(value: unknown): value is { success: false; code?: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { success?: unknown }).success === false
  );
}
