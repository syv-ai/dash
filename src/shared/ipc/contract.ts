import type { IpcFailure } from '../types';

/** Any `IpcResponse`: what every invoke channel answers. */
export type Answer = { success: true; data?: unknown } | IpcFailure;

/**
 * One invoke channel's entry in `InvokeMap` (`./invoke`):
 *
 * - `method`: the `window.electronAPI` method that invokes the channel.
 * - `params`: what that method takes.
 * - `wire`: what crosses IPC and the handler receives.
 * - `result`: what the handler answers.
 *
 * `Direct` is a channel whose bridge arguments cross IPC unchanged: nearly all
 * of them. One that reshapes its arguments (positional → one object) writes
 * `params` and `wire` out instead.
 */
export interface Direct<Method extends string, Args extends unknown[], Result extends Answer> {
  method: Method;
  params: Args;
  wire: Args;
  result: Result;
}
