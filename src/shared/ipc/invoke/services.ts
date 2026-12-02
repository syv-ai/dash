import type { IpcResponse, PortsServiceRequest } from '../../types';
import type { Invoke } from '../contract';

/** The agent-recorded service run, stop and logs commands. */
export interface ServicesInvoke {
  'ports:service:run': Invoke<'portsServiceRun', [req: PortsServiceRequest], IpcResponse<void>>;
  'ports:service:status': Invoke<
    'portsServiceStatus',
    [taskId: string],
    IpcResponse<Record<string, { ownedTabId: string | null }>>
  >;
  'ports:service:releaseTab': Invoke<
    'portsServiceReleaseTab',
    [taskId: string, tabId: string],
    IpcResponse<void>
  >;
}
