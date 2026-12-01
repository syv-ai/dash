import { systemHealthService } from './SystemHealthService';

export { systemHealthService } from './SystemHealthService';

/** Stop the sampling and the memory log (quit). */
export function disposeHealth(): void {
  systemHealthService.stop();
}
