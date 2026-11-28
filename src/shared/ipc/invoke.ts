import type { TokenStatsInvoke } from './invoke/tokenStats';

/**
 * Every channel the renderer invokes and awaits, one interface per handler
 * module (`main/ipc/<domain>Ipc.ts`). Main registers each with `handle`
 * (`main/ipc/handle.ts`), the preload exposes each as its `method`, and
 * `InvokeBridge` (`./bridge`) derives `window.electronAPI` from it.
 */
export type InvokeMap = TokenStatsInvoke;

export type InvokeChannel = keyof InvokeMap;

/** Channels whose bridge arguments go over the wire unchanged. Only these may use the preload's `call()`. */
export type PassThrough = {
  [C in InvokeChannel]: InvokeMap[C]['params'] extends InvokeMap[C]['wire']
    ? InvokeMap[C]['wire'] extends InvokeMap[C]['params']
      ? C
      : never
    : never;
}[InvokeChannel];
