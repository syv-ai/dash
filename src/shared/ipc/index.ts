// The IPC contract between main, the preload and the renderer: types only.
export type { EventArgs, MainEvent, MainEvents, Unsubscribe } from './events';
export type { InvokeChannel, InvokeMap, PassThrough } from './invoke';
export type { SendChannel, SendMap } from './send';
export type {
  InvokeBridge,
  InvokeMethod,
  IpcBridge,
  ListenerBridge,
  ListenerMethod,
  SendBridge,
  SendMethod,
} from './bridge';
