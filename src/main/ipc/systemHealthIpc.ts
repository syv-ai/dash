import { handle } from './handle';
import type { WatchTopicDef } from './watchIpc';
import { systemHealthService } from '@main/services/health';

/** Live sampling (faster), while a page holds the health popover open. */
export const healthWatch: WatchTopicDef<'health'> = {
  key: () => 'health:live',
  start: () => {
    systemHealthService.setLive(true);
    return () => systemHealthService.setLive(false);
  },
};

/** The timeline the health popover draws (`history`), asked for once as it
 *  opens. Its settings arrive through `settings:push`. */
export function registerSystemHealthIpc(): void {
  handle('systemHealth:history', () => ({
    success: true,
    data: systemHealthService.historyPoints(),
  }));
}
