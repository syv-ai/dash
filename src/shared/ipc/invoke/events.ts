import type { IpcResponse } from '../../ipcResponse';
import type { MainEvents, SnapshotEvent } from '../events';
import type { Invoke } from '../contract';

/** Reads of what main's events carry. */
export interface EventsInvoke {
  /** What a whole-state event would carry now; the renderer's `snapshot` narrows it per channel. */
  'events:snapshot': Invoke<
    'eventSnapshot',
    [channel: SnapshotEvent],
    IpcResponse<MainEvents[SnapshotEvent]>
  >;
}
