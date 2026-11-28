import { handle } from './handle';
import { z } from 'zod';
import { AzureDevOpsService, ConnectionConfigService } from '@main/services/forge';

const adoConfigSchema = z.looseObject({
  organizationUrl: z.string(),
  project: z.string(),
  pat: z.string(),
});

export function registerAzureDevOpsIpc(): void {
  handle(
    'ado:check-configured',
    [z.looseObject({ projectId: z.string().optional() })],
    async (_event, args) => {
      return { success: true, data: ConnectionConfigService.isAdoConfigured(args.projectId) };
    },
  );

  handle('ado:test-connection', [adoConfigSchema], async (_event, args) => {
    // A failure rejects with a message naming what to fix (PAT, project, network).
    await AzureDevOpsService.testConnection(args);
    return { success: true, data: true };
  });

  handle(
    'ado:save-config',
    [z.looseObject({ config: adoConfigSchema, projectId: z.string().optional() })],
    async (_event, args) => {
      ConnectionConfigService.saveAdoConfig(args.config, args.projectId);
      return { success: true };
    },
  );

  handle(
    'ado:get-config',
    [z.looseObject({ projectId: z.string().optional() })],
    async (_event, args) => {
      const config = ConnectionConfigService.getAdoConfig(args.projectId);
      return { success: true, data: config };
    },
  );

  handle(
    'ado:remove-config',
    [z.looseObject({ projectId: z.string().optional() })],
    async (_event, args) => {
      ConnectionConfigService.removeAdoConfig(args.projectId);
      return { success: true };
    },
  );

  handle(
    'ado:search-work-items',
    [z.looseObject({ query: z.string(), projectId: z.string().optional() })],
    async (_event, args) => {
      const config = ConnectionConfigService.getAdoConfig(args.projectId);
      if (!config) return { success: false, error: 'Azure DevOps not configured' };
      const items = await AzureDevOpsService.searchWorkItems(config, args.query);
      return { success: true, data: items };
    },
  );

  handle(
    'ado:get-work-item',
    [z.looseObject({ id: z.number(), projectId: z.string().optional() })],
    async (_event, args) => {
      const config = ConnectionConfigService.getAdoConfig(args.projectId);
      if (!config) return { success: false, error: 'Azure DevOps not configured' };
      const item = await AzureDevOpsService.getWorkItem(config, args.id);
      return { success: true, data: item };
    },
  );

  handle(
    'ado:post-branch-comment',
    [
      z.looseObject({
        workItemId: z.number(),
        branch: z.string(),
        projectId: z.string().optional(),
      }),
    ],
    async (_event, args) => {
      const config = ConnectionConfigService.getAdoConfig(args.projectId);
      if (!config) return { success: false, error: 'Azure DevOps not configured' };
      await AzureDevOpsService.postBranchComment(config, args.workItemId, args.branch);
      return { success: true };
    },
  );
}
