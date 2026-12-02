import type {
  AdoConnection,
  AdoTokenKept,
  AzureDevOpsConfig,
  AzureDevOpsWorkItem,
  IpcResponse,
} from '../../types';
import type { Invoke } from '../contract';

/** Azure DevOps work-item search, linking and config. PRs go through prReview. */
export interface AzureDevOpsInvoke {
  /** Whether Dash has a credential for the project's Azure DevOps: a saved
   *  PAT, or the Azure CLI's login. `afresh` asks az again, past its cache. */
  'ado:check-configured': Invoke<
    'adoCheckConfigured',
    [projectId: string, afresh?: boolean],
    IpcResponse<boolean>
  >;
  /** The Entra tenant of the organization the project's remote is on, when
   *  Dash reaches it through the Azure CLI: what `az login --tenant` takes. */
  'ado:az-tenant': Invoke<'adoAzTenant', [projectId: string], IpcResponse<string | null>>;
  /** A blank `pat` means the project's saved one (`ado:save-config` too). */
  'ado:test-connection': Invoke<
    'adoTestConnection',
    [config: AzureDevOpsConfig, projectId: string],
    IpcResponse<boolean>
  >;
  'ado:save-config': Invoke<
    'adoSaveConfig',
    [config: AzureDevOpsConfig, projectId: string],
    IpcResponse<Exclude<AdoTokenKept, 'unreadable'>>
  >;
  'ado:get-config': Invoke<'adoGetConfig', [projectId: string], IpcResponse<AdoConnection | null>>;
  /** False on a dev run on the installed app's data: the connections are the installed Dash's to change. */
  'ado:connections-writable': Invoke<'adoConnectionsWritable', [], IpcResponse<boolean>>;
  'ado:remove-config': Invoke<'adoRemoveConfig', [projectId: string], IpcResponse<void>>;
  'ado:search-work-items': Invoke<
    'adoSearchWorkItems',
    [query: string, projectId: string],
    IpcResponse<AzureDevOpsWorkItem[]>
  >;
}
