import type { MainEvents, SnapshotEvent } from '@shared/ipc';
import { eventsContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { activityMonitor, supervisorService } from '@main/services/session';
import { claudeBillingService, contextUsageService } from '@main/services/claude';
import { limitReadingsService, usageLimitService } from '@main/services/usage';
import { autoUpdateService } from '@main/services/appUpdate';
import { settingsService } from '@main/services/settings';
import { systemHealthService } from '@main/services/health';
import { claudeUpdateService } from '@main/services/claude/update';

/** Each whole-state event's getter: the payload its next push would carry. */
const SNAPSHOTS = {
  'pty:activity': () => activityMonitor.getAll(),
  'pty:statusLine': () => contextUsageService.getAllStatusLine(),
  'claude:billing': () => claudeBillingService.getAll(),
  'usage:limit': () => usageLimitService.get(),
  'usage:rateLimits': () => limitReadingsService.get(),
  'session:list': () => supervisorService.getSessions(),
  'autoUpdate:status': () => autoUpdateService.getStatus(),
  'claudeUpdate:state': () => claudeUpdateService.getState(),
  'settings:values': () => settingsService.read(),
  'systemHealth:snapshot': () => systemHealthService.lastSnapshot(),
} satisfies { [K in SnapshotEvent]: () => MainEvents[K] };

/** `events:snapshot`: a first read of an event that carries whole state. */
export function registerEventsIpc(): void {
  implement(eventsContract, {
    'events:snapshot': (_event, channel) => SNAPSHOTS[channel](),
  });
}
