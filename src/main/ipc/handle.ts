import type { IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import type { Answer, InvokeChannel, InvokeMap } from '@shared/ipc';
import { handleChannel } from './implement';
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

/** A channel still in `InvokeMap`, answered as `handleChannel` (`./implement`) does. */
export function handle<C extends Answering, S extends ArgSchemas<Args<C>>>(
  channel: C,
  schemas: S,
  fn: (
    event: IpcMainInvokeEvent,
    ...args: Extract<Parsed<S>, unknown[]>
  ) => Result<C> | Promise<Result<C>>,
): void {
  const answer = fn as (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
  handleChannel(channel, schemas as readonly z.ZodType[], (event, args) => answer(event, ...args));
}
