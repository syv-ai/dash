import type { IpcResponse } from '../../ipcResponse';
import type { PortsServiceRequest } from '../../ports';
import type { Invoke } from '../contract';

/** The agent-recorded service run, stop and logs commands. */
export interface ServiceInvoke {
  'service:run': Invoke<'portsServiceRun', [req: PortsServiceRequest], IpcResponse<void>>;
  'service:status': Invoke<
    'portsServiceStatus',
    [taskId: string],
    IpcResponse<Record<string, { ownedTabId: string | null }>>
  >;
  'service:releaseTab': Invoke<
    'portsServiceReleaseTab',
    [taskId: string, tabId: string],
    IpcResponse<void>
  >;
}
