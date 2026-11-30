import { handle } from './handle';
import { z } from 'zod';
import type { MainEvents, SnapshotEvent } from '@shared/ipc';
import { activityMonitor } from '@main/services/session';
import { contextUsageService } from '@main/services/claude';
import { usageLimitService } from '@main/services/usage';
import { AutoUpdateService } from '@main/services/appUpdate';
import { claudeUpdateService } from '@main/services/claude/update';

/** Each whole-state event's getter: the payload its next push would carry. */
const SNAPSHOTS = {
  'pty:activity': () => activityMonitor.getAll(),
  'pty:statusLine': () => contextUsageService.getAllStatusLine(),
  'pty:usageLimit': () => usageLimitService.get(),
  'autoUpdate:status': () => AutoUpdateService.getStatus(),
  'claudeUpdate:state': () => claudeUpdateService.getState(),
} satisfies { [K in SnapshotEvent]: () => MainEvents[K] };

const channelSchema = z.enum(Object.keys(SNAPSHOTS) as [SnapshotEvent, ...SnapshotEvent[]]);

/** `events:snapshot`: a first read of an event that carries whole state. */
export function registerSnapshotIpc(): void {
  handle('events:snapshot', [channelSchema], (_event, channel) => ({
    success: true,
    data: SNAPSHOTS[channel](),
  }));
}
