import type { IpcResponse, PortLiveness, TaskPort } from '../../types';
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
  /** Probe the task's ports while the page holds it (and arm its config watch). */
  'ports:watch': Direct<'portsWatch', [taskId: string], IpcResponse<void>>;
  'ports:unwatch': Direct<'portsUnwatch', [taskId: string], IpcResponse<void>>;
  'ports:openUrl': Direct<'portsOpenUrl', [port: number], IpcResponse<void>>;
}
