import { systemHealthService } from './SystemHealthService';

export {
  systemHealthService,
  type HealthWatcher,
  type StartedProcesses,
} from './SystemHealthService';

/** Stop the sampling and the memory log (quit). */
export function disposeHealth(): void {
  systemHealthService.stop();
}
