import { handle, on } from './handle';
import { z } from 'zod';
import { systemHealthService } from '@main/services/health';
import { MEMORY_WARNING_MAX_GB, MEMORY_WARNING_MIN_GB } from '@shared/systemHealth';
import { release, watchFor } from '@main/utils/senderWatches';

const LIVE = 'health:live';

/** Settings → System health, pushed on every change; the health popover
 *  opening or closing (`live`), which samples faster while it is open; and
 *  the timeline it draws (`history`), asked for once as it opens. */
export function registerSystemHealthIpc(): void {
  on(
    'systemHealth:configure',
    [
      z.object({
        alerts: z.boolean(),
        indicator: z.boolean(),
        thresholdGb: z.number().min(MEMORY_WARNING_MIN_GB).max(MEMORY_WARNING_MAX_GB),
      }),
    ],
    (_event, config) => systemHealthService.configure(config),
  );
  handle('systemHealth:history', () => systemHealthService.historyPoints());
  // Held per page (`senderWatches`): a reload or a crash with the popover
  // open ends the fast sampling.
  on('systemHealth:live', [z.boolean()], (event, live) => {
    if (!live) return release(event.sender, LIVE);
    watchFor(event.sender, LIVE, () => {
      systemHealthService.setLive(true);
      return () => systemHealthService.setLive(false);
    });
  });
}
