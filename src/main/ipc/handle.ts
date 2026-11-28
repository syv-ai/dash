import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { InvokeChannel, InvokeMap, SendChannel, SendMap } from '@shared/ipc';

/**
 * The typed registration for the renderer's IPC, checked against the contract
 * (`@shared/ipc`): a channel that is not in the map fails to compile, and so
 * does a handler that expects narrower arguments than cross the wire or
 * answers something else than the renderer is told.
 *
 * The types are erased at run time, so a handler still validates its
 * arguments (`./validate`).
 */

/** Register the handler of an invoke channel. Goes through `ipcMain.handle`, so `instrumentIpc` wraps it. */
export function handle<C extends InvokeChannel>(
  channel: C,
  fn: (
    event: IpcMainInvokeEvent,
    ...args: InvokeMap[C]['wire']
  ) => InvokeMap[C]['result'] | Promise<InvokeMap[C]['result']>,
): void {
  ipcMain.handle(channel, fn as Parameters<typeof ipcMain.handle>[1]);
}

/** Register the listener of a fire-and-forget channel. */
export function on<C extends SendChannel>(
  channel: C,
  fn: (event: IpcMainEvent, ...args: SendMap[C]['args']) => void,
): void {
  ipcMain.on(channel, fn as Parameters<typeof ipcMain.on>[1]);
}
