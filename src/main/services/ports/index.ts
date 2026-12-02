import { portLivenessService } from './PortLivenessService';
import { stopPortsConfigWatch, stopPortsConfigWatches } from './portsConfigWatcher';

export { portLivenessService } from './PortLivenessService';
export { portsConfigEvents, startPortsConfigWatches, watchPortsConfig } from './portsConfigWatcher';
export type { PortsConfigEventMap } from './portsConfigWatcher';
export { detectPortsNeed } from './portsHeuristic';
export { buildPortsSetupPrompt } from './portsSetupPrompt';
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
