import type { IpcResponse, PortsServiceRequest } from '../../types';
import type { Direct } from '../contract';

/** The agent-recorded service run, stop and logs commands. */
export interface ServicesInvoke {
  'ports:service:run': Direct<'portsServiceRun', [req: PortsServiceRequest], IpcResponse<void>>;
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
