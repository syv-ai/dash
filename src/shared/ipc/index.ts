// The IPC contract between main, the preload and the renderer: types only.
export type { EventArgs, MainEvent, MainEvents, SnapshotEvent, Unsubscribe } from './events';
export type { InvokeChannel, InvokeMap, PassThrough } from './invoke';
export type { SendChannel, SendMap } from './send';
export type { Answer } from './contract';
export type { WatchKind, WatchTopic } from './invoke/watch';
export type { InvokeBridge, InvokeMethod, IpcBridge, SendBridge, SendMethod } from './bridge';
