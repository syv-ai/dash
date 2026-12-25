import type { IpcMain } from 'electron';
import type { IpcErrorCode } from '@shared/ipcResponse';
import { reportKey, type ReportKey } from './reportKey';

export interface IpcFailureSink {
  /** A handler answered `{ success: false, code }`. */
  failure(channel: string, code: IpcErrorCode): void;
  /** A handler threw: the renderer gets a rejected invoke, or `handle`'s failure answer. */
  exception(error: unknown, channel: string): void;
}

/** Channels left alone: telemetry's own, so a failing report can't report itself. */
const UNWATCHED = /^telemetry:/;

/** The installed sink's exception report, keyed by its installed `ReportKey`; before install, stderr. */
let reportException: (error: unknown, channel: string, args: readonly unknown[]) => void = (
  error,
  channel,
) => console.error(`[ipc] ${channel} threw:`, error);

/**
 * Report a throw that `handle` answered instead of letting it reject, so it
 * reaches the exception sink with its stack as a rejected invoke does.
 */
export function reportIpcException(
  error: unknown,
  channel: string,
  args: readonly unknown[],
): void {
  if (!UNWATCHED.test(channel)) reportException(error, channel, args);
}

/**
 * Decorate `ipc.handle` so every handler reports its failures.
 * Every handler registered after this reports an `IpcResponse` with `success: false`
 * by its report key (`reportKey.ts`) and code, and a throw as an exception; results
 * pass through unchanged. Call once, before the handlers register (ipc/index.ts).
 */
export function instrumentIpcHandlers(
  ipc: Pick<IpcMain, 'handle'>,
  sink: IpcFailureSink,
  key: ReportKey = reportKey,
): void {
  reportException = (error, channel, args) => sink.exception(error, key(channel, args));
  const handle = ipc.handle.bind(ipc);
  ipc.handle = (channel, listener) => {
    if (UNWATCHED.test(channel)) return handle(channel, listener);
    return handle(channel, async (event, ...args) => {
      let result: unknown;
      try {
        result = await listener(event, ...args);
      } catch (err) {
        reportException(err, channel, args);
        throw err;
      }
      if (isFailure(result)) sink.failure(key(channel, args), result.code ?? 'UNKNOWN');
      return result;
    });
  };
}

function isFailure(value: unknown): value is { success: false; code?: IpcErrorCode } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { success?: unknown }).success === false
  );
}
