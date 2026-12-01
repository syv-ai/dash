import { portLivenessService } from './PortLivenessService';
import { stopPortsConfigWatch } from './PortsConfigWatcher';

export { portLivenessService } from './PortLivenessService';
export {
  portsConfigEvents,
  startPortsConfigWatches,
  // The name main.ts's quit block imports, until its one-dispose-per-package rewrite.
  stopPortsConfigWatches as stopAll,
  watchPortsConfig,
} from './PortsConfigWatcher';
export type { PortsConfigEventMap } from './PortsConfigWatcher';
export { detectPortsNeed } from './PortsHeuristic';
export { buildPortsSetupPrompt } from './PortsSetupPrompt';
export { ServiceRunner } from './ServiceRunner';
export type { OpResult } from './ServiceRunner';
export { WorkspacePortsRuntime } from './WorkspacePortsRuntime';

/** Drop what ports holds for a deleted task: its config watch and its liveness probes. */
export function forgetPortsTask(taskId: string): void {
  stopPortsConfigWatch(taskId);
  portLivenessService.forgetTask(taskId);
}
