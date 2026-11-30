import type { IpcResponse } from '../../types';
import type { MainEvents, SnapshotEvent } from '../events';
import type { Direct } from '../contract';

/** Reads of what main's events carry. */
export interface EventsInvoke {
  /** What a whole-state event would carry now; the renderer's `snapshot` narrows it per channel. */
  'events:snapshot': Direct<
    'eventSnapshot',
    [channel: SnapshotEvent],
    IpcResponse<MainEvents[SnapshotEvent]>
  >;
}
