import type { IpcResponse, PortLiveness, TaskPort } from '../../types';
import type { Direct } from '../contract';

/** Workspace ports: the task's ports, their liveness, opening one. */
export interface PortsInvoke {
  'ports:list': Direct<'portsList', [taskId: string], IpcResponse<TaskPort[]>>;
  'ports:refresh': Direct<'portsRefresh', [taskId: string], IpcResponse<TaskPort[]>>;
  'ports:liveness:get': Direct<
    'portsLivenessGet',
    [taskId: string],
    IpcResponse<Record<number, PortLiveness>>
  >;
  'ports:openUrl': Direct<'portsOpenUrl', [port: number], IpcResponse<void>>;
}
