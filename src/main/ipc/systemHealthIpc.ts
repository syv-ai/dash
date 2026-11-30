import { handle, on } from './handle';
import type { WatchTopicDef } from './watchIpc';
import { z } from 'zod';
import { systemHealthService } from '@main/services/health';
import { MEMORY_WARNING_MAX_GB, MEMORY_WARNING_MIN_GB } from '@shared/systemHealth';

/** Live sampling (faster), while a page holds the health popover open. */
export const healthWatch: WatchTopicDef<'health'> = {
  key: () => 'health:live',
  start: () => {
    systemHealthService.setLive(true);
    return () => systemHealthService.setLive(false);
  },
};

/** Settings → System health, pushed on every change; and the timeline the
 *  health popover draws (`history`), asked for once as it opens. */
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
}
