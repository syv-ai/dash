import type { PortLiveness, TaskPort } from '@shared/ports';
import { useResource, useWatch } from '@renderer/platform';
import {
  portsList,
  portsLiveness,
  portsServices,
  portsSummary,
  portsWatch,
  refreshPorts,
  shownPorts,
  usePortsRefreshing,
  type PortsSummary,
  type ServiceStates,
} from './store';

export interface PortsState extends PortsSummary {
  ports: TaskPort[];
  liveness: Record<number, PortLiveness>;
  /** Per-service Dash ownership, keyed by service label. */
  serviceStates: ServiceStates;
  refreshing: boolean;
  hasContent: boolean;
  refresh: () => Promise<void>;
}

const NO_LIVENESS: Record<number, PortLiveness> = {};
const NO_SERVICES: ServiceStates = {};
const noRefresh = () => Promise.resolve();

/**
 * The ports drawer's view of a task (`store.ts`). `keepPrevious` on the list
 * only (`shownPorts`): another task's "up" is wrong here.
 */
export function usePortsState(taskId: string | null): PortsState {
  useWatch(portsWatch, taskId);
  const list = useResource(portsList, taskId, { keepPrevious: true });
  const liveness = useResource(portsLiveness, taskId).data ?? NO_LIVENESS;
  const serviceStates = useResource(portsServices, taskId).data ?? NO_SERVICES;
  const refreshing = usePortsRefreshing(taskId);

  const { ports, hasContent } = shownPorts(list);
  return {
    ports,
    liveness,
    serviceStates,
    ...portsSummary(ports, liveness, serviceStates),
    refreshing,
    hasContent,
    refresh: taskId === null ? noRefresh : () => refreshPorts(taskId),
  };
}
