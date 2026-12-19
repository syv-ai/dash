import { z } from 'zod';
import { SNAPSHOT_EVENTS, type MainEvents, type SnapshotEvent } from '../events';
import { invoke, returns, type DomainContract } from './define';

export const eventsContract = {
  /** What a whole-state event would carry now; the renderer's `snapshot` narrows it per channel. */
  'events:snapshot': invoke([z.enum(SNAPSHOT_EVENTS)], returns<MainEvents[SnapshotEvent]>()),
} satisfies DomainContract<'events'>;
