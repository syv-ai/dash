import { portLivenessService } from './PortLivenessService';
import { retirePortsConfigWatch, stopPortsConfigWatches } from './portsConfigWatcher';

export { portLivenessService } from './PortLivenessService';
export { portsConfigEvents, startPortsConfigWatches, watchPortsConfig } from './portsConfigWatcher';
export type { PortsConfigEventMap } from './portsConfigWatcher';
export { detectPortsNeed } from './portsHeuristic';
export { buildPortsSetupPrompt } from './portsSetupPrompt';
export { ServiceRunner } from './ServiceRunner';
export type { OpResult } from './ServiceRunner';
export { WorkspacePortsRuntime } from './WorkspacePortsRuntime';

/** Drop what ports holds for a task being deleted, its liveness probes and its config watch, which no later hold re-arms. */
export function forgetPortsTask(taskId: string): void {
  retirePortsConfigWatch(taskId);
  portLivenessService.forgetTask(taskId);
}

/** Close every config watch and liveness probe (quit). */
export function disposePorts(): void {
  stopPortsConfigWatches();
  portLivenessService.clearAll();
}
