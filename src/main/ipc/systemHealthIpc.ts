import { systemHealthContract } from '@shared/ipc/contracts';
import { implement } from './implement';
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

export function registerSystemHealthIpc(): void {
  implement(systemHealthContract, {
    'systemHealth:history': () => systemHealthService.historyPoints(),
    'systemHealth:stopProcess': (_event, { taskId, pid }) =>
      systemHealthService.stopProcess(taskId, pid),
  });
}
