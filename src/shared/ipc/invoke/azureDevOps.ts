import type { AzureDevOpsConfig, AzureDevOpsWorkItem, IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** Azure DevOps work-item search, linking and config. PRs go through prReview. */
export interface AzureDevOpsInvoke {
  'ado:check-configured': {
    method: 'adoCheckConfigured';
    params: [projectId?: string];
    wire: [args: { projectId?: string }];
    result: IpcResponse<boolean>;
  };
  'ado:test-connection': Direct<
    'adoTestConnection',
    [config: AzureDevOpsConfig],
    IpcResponse<boolean>
  >;
  'ado:save-config': {
    method: 'adoSaveConfig';
    params: [config: AzureDevOpsConfig, projectId?: string];
    wire: [args: { config: AzureDevOpsConfig; projectId?: string }];
    result: IpcResponse<void>;
  };
  'ado:get-config': {
    method: 'adoGetConfig';
    params: [projectId?: string];
    wire: [args: { projectId?: string }];
    result: IpcResponse<AzureDevOpsConfig | null>;
  };
  'ado:remove-config': {
    method: 'adoRemoveConfig';
    params: [projectId?: string];
    wire: [args: { projectId?: string }];
    result: IpcResponse<void>;
  };
  'ado:search-work-items': {
    method: 'adoSearchWorkItems';
    params: [query: string, projectId?: string];
    wire: [args: { query: string; projectId?: string }];
    result: IpcResponse<AzureDevOpsWorkItem[]>;
  };
  'ado:get-work-item': {
    method: 'adoGetWorkItem';
    params: [id: number, projectId?: string];
    wire: [args: { id: number; projectId?: string }];
    result: IpcResponse<AzureDevOpsWorkItem>;
  };
  'ado:post-branch-comment': {
    method: 'adoPostBranchComment';
    params: [workItemId: number, branch: string, projectId?: string];
    wire: [args: { workItemId: number; branch: string; projectId?: string }];
    result: IpcResponse<void>;
  };
}
