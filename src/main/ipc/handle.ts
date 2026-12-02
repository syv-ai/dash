import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import type { Answer, InvokeChannel, InvokeMap, SendChannel, SendMap } from '@shared/ipc';
import { errorResponse, IpcError } from '@main/utils/errors';
import { reportIpcException } from './instrumentIpc';
import { parseArgs, type Parsed, type ArgSchemas } from './validate';

/*
 * A channel not in the contract (`@shared/ipc`) fails to compile, as does a handler
 * narrower than its arguments or answering something else. The types are erased at
 * run time, so each argument also names a zod schema `handle` parses first.
 */

type Args<C extends InvokeChannel> = InvokeMap[C]['args'];
type Result<C extends InvokeChannel> = InvokeMap[C]['result'];

/** Channels that answer an `IpcResponse`: every one, so a channel whose
 *  contract answers anything else can't be registered. */
type Answering = { [C in InvokeChannel]: Result<C> extends Answer ? C : never }[InvokeChannel];

/** Channels that cross with no arguments: nothing to validate. */
type Bare = { [C in Answering]: Args<C> extends [] ? C : never }[Answering];

type Handler<C extends InvokeChannel> = (
  event: IpcMainInvokeEvent,
  ...args: Args<C>
) => Result<C> | Promise<Result<C>>;

type AnyHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

/**
 * Through `ipcMain.handle`, so `instrumentIpc` wraps it. A bad argument answers
 * `{ success: false, code: 'VALIDATION' }` without running `fn`, and a throw from
 * `fn` answers through `errorResponse`, never a rejected invoke: an `IpcError`
 * as its coded failure, anything else as `UNKNOWN`, also sent to the exception sink.
 */
export function handle<C extends Bare>(channel: C, fn: Handler<C>): void;
export function handle<C extends Answering, S extends ArgSchemas<Args<C>>>(
  channel: C,
  schemas: S,
  fn: (
    event: IpcMainInvokeEvent,
    ...args: Extract<Parsed<S>, unknown[]>
  ) => Result<C> | Promise<Result<C>>,
): void;
export function handle(
  channel: InvokeChannel,
  schemasOrFn: readonly z.ZodType[] | AnyHandler,
  maybeFn?: AnyHandler,
): void {
  const [schemas, fn] =
    typeof schemasOrFn === 'function' ? [[], schemasOrFn] : [schemasOrFn, maybeFn as AnyHandler];
  ipcMain.handle(channel, async (event, ...raw: unknown[]) => {
    try {
      return await fn(event, ...parseArgs(channel, schemas, raw));
    } catch (error) {
      // An IpcError is an expected answer (a bad argument, a domain refusal);
      // anything else is a bug or a failure underneath, reported with its stack.
      if (!(error instanceof IpcError)) reportIpcException(error, channel, raw);
      return errorResponse(error);
    }
  });
}

/**
 * Register the listener of a fire-and-forget channel, one schema per argument
 * as for `handle`. With no caller to answer, a bad argument is logged and the
 * message dropped; `fn` only ever sees the parsed values.
 */
export function on<C extends SendChannel, S extends ArgSchemas<SendMap[C]['args']>>(
  channel: C,
  schemas: S,
  fn: (event: IpcMainEvent, ...args: Extract<Parsed<S>, unknown[]>) => void,
): void {
  const list = schemas as readonly z.ZodType[];
  const listener = fn as (event: IpcMainEvent, ...args: unknown[]) => void;
  ipcMain.on(channel, (event, ...raw: unknown[]) => {
    let args: unknown[];
    try {
      args = parseArgs(channel, list, raw);
    } catch (error) {
      console.error(`[ipc] dropping ${channel}: ${(error as Error).message}`);
      return;
    }
    listener(event, ...args);
  });
}
