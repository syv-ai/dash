import type { IpcFailure } from '../ipcResponse';

/** Any `IpcResponse`: what every invoke channel answers. */
export type Answer = { success: true; data?: unknown } | IpcFailure;

/**
 * One invoke channel's entry in `InvokeMap` (`./invoke`):
 *
 * - `method`: the `window.electronAPI` method that invokes the channel.
 * - `args`: what that method takes, which crosses IPC unchanged to the handler.
 * - `result`: what the handler answers.
 */
export interface Invoke<Method extends string, Args extends unknown[], Result extends Answer> {
  method: Method;
  args: Args;
  result: Result;
}
