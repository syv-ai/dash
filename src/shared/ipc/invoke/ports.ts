import type { IpcResponse, PortHeuristicResult, PortLiveness, TaskPort } from '../../types';
import type { Direct } from '../contract';

/** Workspace ports: liveness polling and the config watch. */
export interface PortsInvoke {
  'ports:list': Direct<'portsList', [taskId: string], IpcResponse<TaskPort[]>>;
  'ports:refresh': Direct<'portsRefresh', [taskId: string], IpcResponse<TaskPort[]>>;
  'ports:liveness:get': Direct<
    'portsLivenessGet',
    [taskId: string],
    IpcResponse<Record<number, PortLiveness>>
  >;
  'ports:unwatch': Direct<'portsUnwatch', [taskId: string], IpcResponse<void>>;
  'ports:openUrl': Direct<'portsOpenUrl', [port: number], IpcResponse<void>>;
  'ports:detect': Direct<'portsDetect', [taskId: string], IpcResponse<PortHeuristicResult>>;
  'ports:watchConfig': Direct<'portsWatchConfig', [taskId: string], IpcResponse<void>>;
}
