import { portLivenessService } from './PortLivenessService';
import { stopPortsConfigWatch, stopPortsConfigWatches } from './PortsConfigWatcher';

export { portLivenessService } from './PortLivenessService';
export { portsConfigEvents, startPortsConfigWatches, watchPortsConfig } from './PortsConfigWatcher';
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

/** Close every config watch and liveness probe (quit). */
export function disposePorts(): void {
  stopPortsConfigWatches();
  portLivenessService.clearAll();
}
