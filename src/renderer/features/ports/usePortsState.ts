import type { PortLiveness, TaskPort } from '@shared/types';
import { useResource, useWatch } from '@renderer/platform';
import {
  portsList,
  portsLiveness,
  portsServices,
  portsSummary,
  portsWatch,
  refreshPorts,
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

const NO_PORTS: TaskPort[] = [];
const NO_LIVENESS: Record<number, PortLiveness> = {};
const NO_SERVICES: ServiceStates = {};
const noRefresh = () => Promise.resolve();

/**
 * The ports drawer's view of a task (`store.ts`): holds main's liveness watch
 * while mounted and reads the three resources.
 *
 * `keepPrevious` on the list only, and only for `hasContent`: on a task
 * switch the drawer's split keeps its place until the new list lands, but
 * its rows are never another task's (a row's Run acts on the task). Liveness
 * and service states never carry over: another task's "up" is wrong here.
 */
export function usePortsState(taskId: string | null): PortsState {
  useWatch(portsWatch, taskId);
  const list = useResource(portsList, taskId, { keepPrevious: true });
  const liveness = useResource(portsLiveness, taskId).data ?? NO_LIVENESS;
  const serviceStates = useResource(portsServices, taskId).data ?? NO_SERVICES;
  const refreshing = usePortsRefreshing(taskId);

  const ports = (!list.placeholder && list.data) || NO_PORTS;
  return {
    ports,
    liveness,
    serviceStates,
    ...portsSummary(ports, liveness, serviceStates),
    refreshing,
    hasContent: (list.data?.length ?? 0) > 0,
    refresh: taskId === null ? noRefresh : () => refreshPorts(taskId),
  };
}
