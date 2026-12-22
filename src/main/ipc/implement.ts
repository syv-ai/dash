import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import type { ArgsOut, DataOf, InvokeDef, SendDef } from '@shared/ipc/contracts';
import { errorResponse, IpcError } from '@main/utils/errors';
import { reportIpcException } from './instrumentIpc';
import { parseArgs } from './validate';

type Channels = Record<string, InvokeDef | SendDef>;

/** One handler per channel of a contract: an invoke's returns its data, a send's nothing. */
export type Handlers<C extends Channels> = {
  [K in keyof C]: C[K] extends InvokeDef
    ? (event: IpcMainInvokeEvent, ...args: ArgsOut<C[K]>) => DataOf<C[K]> | Promise<DataOf<C[K]>>
    : (event: IpcMainEvent, ...args: ArgsOut<C[K]>) => void;
};

type Answer = (event: IpcMainInvokeEvent, args: unknown[]) => unknown;
type Listener = (event: IpcMainEvent, args: unknown[]) => void;

/**
 * Through `ipcMain.handle`, so `instrumentIpc` wraps it. A bad argument answers
 * `{ success: false, code: 'VALIDATION' }` without running `answer`, and a throw
 * answers through `errorResponse`, never a rejected invoke: an `IpcError` as its
 * coded failure, anything else as `UNKNOWN`, also sent to the exception sink.
 */
export function handleChannel(
  channel: string,
  schemas: readonly z.ZodType[],
  answer: Answer,
): void {
  ipcMain.handle(channel, async (event, ...raw: unknown[]) => {
    try {
      return await answer(event, parseArgs(channel, schemas, raw));
    } catch (error) {
      // An IpcError is an expected answer (a bad argument, a domain refusal);
      // anything else is a bug or a failure underneath, reported with its stack.
      if (!(error instanceof IpcError)) {
        // The report leaves out what names the person's work (a git command's `cmd`, its output).
        console.error(`[ipc] ${channel} failed:`, error);
        reportIpcException(error, channel, raw);
      }
      return errorResponse(error);
    }
  });
}

/** Through `ipcMain.on`. With no caller to answer, a bad argument is logged and the message dropped. */
function listenChannel(channel: string, schemas: readonly z.ZodType[], listener: Listener): void {
  ipcMain.on(channel, (event, ...raw: unknown[]) => {
    let args: unknown[];
    try {
      args = parseArgs(channel, schemas, raw);
    } catch (error) {
      console.error(`[ipc] dropping ${channel}: ${(error as Error).message}`);
      return;
    }
    listener(event, args);
  });
}

/** Runs a send's handler at once; with no caller to answer, its throw or rejection is logged. */
async function logged(channel: string, run: () => unknown): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(`[ipc] ${channel} failed:`, error);
  }
}

type AnyHandler = (event: IpcMainEvent | IpcMainInvokeEvent, ...args: unknown[]) => unknown;

/**
 * Register a domain's channels: each parses its arguments with the contract's
 * schemas before its handler runs, and an invoke's data is answered as
 * `{ success: true, data }` (no `data` for none). Throws, registering nothing,
 * when a channel has no handler.
 */
export function implement<C extends Channels>(contract: C, handlers: Handlers<C>): void {
  // The types demand every handler, but a cast or a spread of a partial table
  // gets past them, and a missing one would only fail when first invoked.
  const missing = Object.keys(contract).filter(
    (channel) => typeof (handlers as Record<string, unknown>)[channel] !== 'function',
  );
  if (missing.length > 0) throw new Error(`implement: no handler for ${missing.join(', ')}`);
  for (const [channel, def] of Object.entries(contract)) {
    const handler = handlers[channel] as AnyHandler;
    if (def.kind === 'send') {
      listenChannel(
        channel,
        def.args,
        (event, args) => void logged(channel, () => handler(event, ...args)),
      );
      continue;
    }
    handleChannel(channel, def.args, async (event, args) => {
      const data = await handler(event, ...args);
      return data === undefined ? { success: true } : { success: true, data };
    });
  }
}
