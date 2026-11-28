import type { IpcResponse, TaskPort } from '../../types';
import type { Direct } from '../contract';

/** The agent-recorded service run, stop and logs commands. */
export interface ServicesInvoke {
  'ports:service:start': Direct<
    'portsServiceStart',
    [taskId: string, port: TaskPort],
    IpcResponse<void>
  >;
  'ports:service:stop': Direct<
    'portsServiceStop',
    [taskId: string, port: TaskPort],
    IpcResponse<void>
  >;
  'ports:service:logs': Direct<
    'portsServiceLogs',
    [taskId: string, port: TaskPort],
    IpcResponse<void>
  >;
  'ports:service:startAll': Direct<
    'portsServiceStartAll',
    [taskId: string],
    IpcResponse<{ started: string[]; failed: string[] }>
  >;
  'ports:service:stopAll': Direct<
    'portsServiceStopAll',
    [taskId: string],
    IpcResponse<{ stopped: string[]; failed: string[] }>
  >;
  'ports:service:status': Direct<
    'portsServiceStatus',
    [taskId: string],
    IpcResponse<Record<string, { ownedTabId: string | null }>>
  >;
  'ports:service:releaseTab': Direct<
    'portsServiceReleaseTab',
    [taskId: string, tabId: string],
    IpcResponse<void>
  >;
}
