import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import type { IpcResponse } from '@shared/types';
import type { InvokeChannel, InvokeMap, SendChannel, SendMap } from '@shared/ipc';
import { errorResponse, IpcError } from '@main/utils/errors';
import { reportIpcException } from './instrumentIpc';
import { parseWire, type Parsed, type WireSchemas } from './validate';

/**
 * The typed registration for the renderer's IPC, checked against the contract
 * (`@shared/ipc`): a channel that is not in the map fails to compile, and so
 * does a handler that expects narrower arguments than cross the wire or
 * answers something else than the renderer is told.
 *
 * The types are erased at run time, so a channel that takes arguments names a
 * zod schema for each, and `handle` parses them before the handler runs.
 */

type Wire<C extends InvokeChannel> = InvokeMap[C]['wire'];
type Result<C extends InvokeChannel> = InvokeMap[C]['result'];

/** Channels that cross with no arguments: nothing to validate. */
type Bare = { [C in InvokeChannel]: Wire<C> extends [] ? C : never }[InvokeChannel];

/** Channels whose answer is an `IpcResponse`, so a failure can be answered instead of thrown. */
type Answering = {
  [C in InvokeChannel]: IpcResponse<never> extends Result<C> ? C : never;
}[InvokeChannel];

type Handler<C extends InvokeChannel> = (
  event: IpcMainInvokeEvent,
  ...args: Wire<C>
) => Result<C> | Promise<Result<C>>;

/**
 * Register the handler of an invoke channel. Goes through `ipcMain.handle`, so
 * `instrumentIpc` wraps it.
 *
 * - `handle(channel, fn)`: a channel with no arguments; `fn` answers as it likes.
 * - `handle(channel, schemas, fn)`: one schema per wire argument, each parsing to
 *   what the contract says crosses. `fn` gets the parsed values (zod's output).
 *   A bad argument answers `{ success: false, code: 'VALIDATION' }` without
 *   running `fn`, and a throw from `fn` answers through `errorResponse`: never
 *   a rejected invoke. A throw other than an `IpcError` also goes to the
 *   exception sink (`reportIpcException`), as a rejection would.
 */
export function handle<C extends Bare>(channel: C, fn: Handler<C>): void;
export function handle<C extends Answering, S extends WireSchemas<Wire<C>>>(
  channel: C,
  schemas: S,
  fn: (
    event: IpcMainInvokeEvent,
    ...args: Extract<Parsed<S>, unknown[]>
  ) => Result<C> | Promise<Result<C>>,
): void;
export function handle(
  channel: InvokeChannel,
  schemasOrFn: readonly z.ZodType[] | ((event: IpcMainInvokeEvent, ...args: never[]) => unknown),
  maybeFn?: (event: IpcMainInvokeEvent, ...args: never[]) => unknown,
): void {
  if (typeof schemasOrFn === 'function') {
    ipcMain.handle(channel, schemasOrFn as Parameters<typeof ipcMain.handle>[1]);
    return;
  }
  const schemas = schemasOrFn;
  const fn = maybeFn as (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
  ipcMain.handle(channel, async (event, ...raw: unknown[]) => {
    try {
      return await fn(event, ...parseWire(channel, schemas, raw));
    } catch (error) {
      // An IpcError is an expected answer (a bad argument, a domain refusal);
      // anything else is a bug or a failure underneath, reported with its stack.
      if (!(error instanceof IpcError)) reportIpcException(error, channel);
      return errorResponse(error);
    }
  });
}

/**
 * Register the listener of a fire-and-forget channel, one schema per argument
 * as for `handle`. With no caller to answer, a bad argument is logged and the
 * message dropped; `fn` only ever sees the parsed values.
 */
export function on<C extends SendChannel, S extends WireSchemas<SendMap[C]['args']>>(
  channel: C,
  schemas: S,
  fn: (event: IpcMainEvent, ...args: Extract<Parsed<S>, unknown[]>) => void,
): void {
  const list = schemas as readonly z.ZodType[];
  const listener = fn as (event: IpcMainEvent, ...args: unknown[]) => void;
  ipcMain.on(channel, (event, ...raw: unknown[]) => {
    let args: unknown[];
    try {
      args = parseWire(channel, list, raw);
    } catch (error) {
      console.error(`[ipc] dropping ${channel}: ${(error as Error).message}`);
      return;
    }
    listener(event, ...args);
  });
}
