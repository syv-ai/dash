/**
 * The shape of one invoke channel's entry in `InvokeMap` (`./invoke`).
 *
 * - `method`: the `window.electronAPI` method that invokes the channel.
 * - `params`: what that method takes.
 * - `wire`: what crosses IPC and the handler receives.
 * - `result`: what the handler answers.
 */
export interface InvokeEntry {
  method: string;
  params: unknown[];
  wire: unknown[];
  result: unknown;
}

/**
 * A channel whose bridge arguments cross IPC unchanged: nearly all of them.
 * One that reshapes its arguments (positional → one object) writes `params`
 * and `wire` out instead.
 */
export interface Direct<Method extends string, Args extends unknown[], Result> {
  method: Method;
  params: Args;
  wire: Args;
  result: Result;
}
