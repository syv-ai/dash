// The IPC contract between main, the preload and the renderer: types, and the
// snapshot events, a list main also checks `events:snapshot` against at run time.
export { SNAPSHOT_EVENTS } from './events';
export type {
  EventArgs,
  MainEvent,
  MainEvents,
  PayloadArgs,
  SnapshotEvent,
  Unsubscribe,
} from './events';
export type { InvokeChannel, InvokeMap } from './invoke';
export type { SendChannel, SendMap } from './send';
export type { Answer } from './contract';
export type { WatchKind, WatchTopic } from './invoke/watch';
export type {
  ChannelBridge,
  InvokeBridge,
  InvokeMethod,
  IpcBridge,
  SendBridge,
  SendMethod,
} from './bridge';
