import { handle } from './handle';
import { z } from 'zod';
import { SNAPSHOT_EVENTS, type MainEvents, type SnapshotEvent } from '@shared/ipc';
import { activityMonitor, supervisorService } from '@main/services/session';
import { claudeBillingService, contextUsageService } from '@main/services/claude';
import { usageLimitService } from '@main/services/usage';
import { AutoUpdateService } from '@main/services/appUpdate';
import { claudeUpdateService } from '@main/services/claude/update';

/** Each whole-state event's getter: the payload its next push would carry. */
const SNAPSHOTS = {
  'pty:activity': () => activityMonitor.getAll(),
  'pty:statusLine': () => contextUsageService.getAllStatusLine(),
  'claude:billing': () => claudeBillingService.getAll(),
  'usage:limit': () => usageLimitService.get(),
  'session:list': () => supervisorService.getSessions(),
  'autoUpdate:status': () => AutoUpdateService.getStatus(),
  'claudeUpdate:state': () => claudeUpdateService.getState(),
} satisfies { [K in SnapshotEvent]: () => MainEvents[K] };

const channelSchema = z.enum(SNAPSHOT_EVENTS);

/** `events:snapshot`: a first read of an event that carries whole state. */
export function registerEventsIpc(): void {
  handle('events:snapshot', [channelSchema], (_event, channel) => ({
    success: true,
    data: SNAPSHOTS[channel](),
  }));
}
