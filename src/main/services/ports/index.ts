import { portLivenessService } from './PortLivenessService';
import { portsConfigWatcher } from './PortsConfigWatcher';

export { portLivenessService } from './PortLivenessService';
export { portsConfigWatcher } from './PortsConfigWatcher';
export type { PortsConfigEventMap } from './PortsConfigWatcher';
export { detectPortsNeed } from './portsHeuristic';
export { buildPortsSetupPrompt } from './portsSetupPrompt';
export { ServiceRunner } from './ServiceRunner';
export type { OpResult } from './ServiceRunner';
export { getTaskPortEnv, getTaskPorts, getWorktreePortEnv, setupTaskPorts } from './taskPorts';

/** Drop what ports holds for a task being deleted, its liveness probes and its config watch, which no later hold re-arms. */
export function forgetPortsTask(taskId: string): void {
  portsConfigWatcher.retire(taskId);
  portLivenessService.forgetTask(taskId);
}

/** Close every config watch and liveness probe (quit). */
export function disposePorts(): void {
  portsConfigWatcher.dispose();
  portLivenessService.clearAll();
}
