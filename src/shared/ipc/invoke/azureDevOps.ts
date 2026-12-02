import type {
  AdoConnection,
  AdoTokenKept,
  AzureDevOpsConfig,
  AzureDevOpsWorkItem,
  IpcResponse,
} from '../../types';
import type { Direct } from '../contract';

/** Azure DevOps work-item search, linking and config. PRs go through prReview. */
export interface AzureDevOpsInvoke {
  /** Whether Dash has a credential for the project's Azure DevOps: a saved
   *  PAT, or the Azure CLI's login. `afresh` asks az again, past its cache. */
  'ado:check-configured': {
    method: 'adoCheckConfigured';
    params: [projectId: string, afresh?: boolean];
    wire: [args: { projectId: string; afresh?: boolean }];
    result: IpcResponse<boolean>;
  };
  /** The Entra tenant of the organization the project's remote is on, when
   *  Dash reaches it through the Azure CLI: what `az login --tenant` takes. */
  'ado:az-tenant': {
    method: 'adoAzTenant';
    params: [projectId: string];
    wire: [args: { projectId: string }];
    result: IpcResponse<string | null>;
  };
  /** A blank `pat` means the project's saved one (`ado:save-config` too). */
  'ado:test-connection': {
    method: 'adoTestConnection';
    params: [config: AzureDevOpsConfig, projectId: string];
    wire: [args: { config: AzureDevOpsConfig; projectId: string }];
    result: IpcResponse<boolean>;
  };
  'ado:save-config': {
    method: 'adoSaveConfig';
    params: [config: AzureDevOpsConfig, projectId: string];
    wire: [args: { config: AzureDevOpsConfig; projectId: string }];
    result: IpcResponse<Exclude<AdoTokenKept, 'unreadable'>>;
  };
  'ado:get-config': {
    method: 'adoGetConfig';
    params: [projectId: string];
    wire: [args: { projectId: string }];
    result: IpcResponse<AdoConnection | null>;
  };
  /** False on a dev run on the installed app's data: the connections are the installed Dash's to change. */
  'ado:connections-writable': Direct<'adoConnectionsWritable', [], IpcResponse<boolean>>;
  'ado:remove-config': {
    method: 'adoRemoveConfig';
    params: [projectId: string];
    wire: [args: { projectId: string }];
    result: IpcResponse<void>;
  };
  'ado:search-work-items': {
    method: 'adoSearchWorkItems';
    params: [query: string, projectId: string];
    wire: [args: { query: string; projectId: string }];
    result: IpcResponse<AzureDevOpsWorkItem[]>;
  };
}
