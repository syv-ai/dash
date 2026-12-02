import type {
  AdoConnection,
  AdoTokenKept,
  AzureDevOpsConfig,
  AzureDevOpsWorkItem,
} from '../../ado';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** Azure DevOps work-item search, linking and config. PRs go through prReview. */
export interface AdoInvoke {
  /** Whether Dash has a credential for the project's Azure DevOps: a saved
   *  PAT, or the Azure CLI's login. `afresh` asks az again, past its cache. */
  'ado:checkConfigured': Invoke<
    'adoCheckConfigured',
    [projectId: string, afresh?: boolean],
    IpcResponse<boolean>
  >;
  /** The Entra tenant of the organization the project's remote is on, when
   *  Dash reaches it through the Azure CLI: what `az login --tenant` takes. */
  'ado:azTenant': Invoke<'adoAzTenant', [projectId: string], IpcResponse<string | null>>;
  /** A blank `pat` means the project's saved one (`ado:saveConfig` too). */
  'ado:testConnection': Invoke<
    'adoTestConnection',
    [config: AzureDevOpsConfig, projectId: string],
    IpcResponse<boolean>
  >;
  'ado:saveConfig': Invoke<
    'adoSaveConfig',
    [config: AzureDevOpsConfig, projectId: string],
    IpcResponse<Exclude<AdoTokenKept, 'unreadable'>>
  >;
  'ado:getConfig': Invoke<'adoGetConfig', [projectId: string], IpcResponse<AdoConnection | null>>;
  /** False on a dev run on the installed app's data: the connections are the installed Dash's to change. */
  'ado:connectionsWritable': Invoke<'adoConnectionsWritable', [], IpcResponse<boolean>>;
  'ado:removeConfig': Invoke<'adoRemoveConfig', [projectId: string], IpcResponse<void>>;
  'ado:searchWorkItems': Invoke<
    'adoSearchWorkItems',
    [query: string, projectId: string],
    IpcResponse<AzureDevOpsWorkItem[]>
  >;
}
