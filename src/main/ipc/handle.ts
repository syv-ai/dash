import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import type { Answer, InvokeChannel, InvokeMap, SendChannel, SendMap } from '@shared/ipc';
import { handleChannel, listenChannel } from './implement';
import type { Parsed, ArgSchemas } from './validate';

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

/** A channel still in `InvokeMap`, answered as `handleChannel` (`./implement`) does. */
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
  handleChannel(channel, schemas, (event, args) => fn(event, ...args));
}

/** The listener of a channel still in `SendMap`, one schema per argument as for `handle`. */
export function on<C extends SendChannel, S extends ArgSchemas<SendMap[C]['args']>>(
  channel: C,
  schemas: S,
  fn: (event: IpcMainEvent, ...args: Extract<Parsed<S>, unknown[]>) => void,
): void {
  const list = schemas as readonly z.ZodType[];
  const listener = fn as (event: IpcMainEvent, ...args: unknown[]) => void;
  listenChannel(channel, list, (event, args) => listener(event, ...args));
}
