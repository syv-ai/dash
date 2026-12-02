import type { IpcResponse, PortLiveness, TaskPort } from '../../types';
import type { Invoke } from '../contract';

/** Workspace ports: the task's ports, their liveness, opening one. */
export interface PortsInvoke {
  'ports:list': Invoke<'portsList', [taskId: string], IpcResponse<TaskPort[]>>;
  'ports:refresh': Invoke<'portsRefresh', [taskId: string], IpcResponse<TaskPort[]>>;
  'ports:liveness:get': Invoke<
    'portsLivenessGet',
    [taskId: string],
    IpcResponse<Record<number, PortLiveness>>
  >;
  'ports:openUrl': Invoke<'portsOpenUrl', [port: number], IpcResponse<void>>;
}
