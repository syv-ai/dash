import type {
  AdoConnection,
  AdoTokenKept,
  AzureDevOpsConfig,
  AzureDevOpsWorkItem,
  IpcResponse,
} from '../../types';

/** Azure DevOps work-item search, linking and config. PRs go through prReview. */
export interface AzureDevOpsInvoke {
  'ado:check-configured': {
    method: 'adoCheckConfigured';
    params: [projectId: string];
    wire: [args: { projectId: string }];
    result: IpcResponse<boolean>;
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
