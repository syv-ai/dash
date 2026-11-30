import { handle } from './handle';
import { z } from 'zod';
import { AzureDevOpsService, ConnectionConfigService } from '@main/services/forge';

const adoConfigSchema = z.looseObject({
  // The PAT goes to this host: https only, checked here, not just in the form.
  organizationUrl: z.url({ protocol: /^https$/ }),
  project: z.string(),
  pat: z.string(),
});

export function registerAzureDevOpsIpc(): void {
  handle('ado:connections-writable', () => ConnectionConfigService.writable());

  handle(
    'ado:check-configured',
    [z.looseObject({ projectId: z.string() })],
    async (_event, args) => {
      return { success: true, data: ConnectionConfigService.isAdoConfigured(args.projectId) };
    },
  );

  handle(
    'ado:test-connection',
    [z.looseObject({ config: adoConfigSchema, projectId: z.string() })],
    async (_event, args) => {
      // A failure rejects with a message naming what to fix (PAT, project, network).
      await AzureDevOpsService.testConnection(
        ConnectionConfigService.withSavedPat(args.config, args.projectId),
      );
      return { success: true, data: true };
    },
  );

  handle(
    'ado:save-config',
    [z.looseObject({ config: adoConfigSchema, projectId: z.string() })],
    async (_event, args) => {
      return {
        success: true,
        data: ConnectionConfigService.saveAdoConfig(args.config, args.projectId),
      };
    },
  );

  handle('ado:get-config', [z.looseObject({ projectId: z.string() })], async (_event, args) => {
    return { success: true, data: ConnectionConfigService.getAdoConnection(args.projectId) };
  });

  handle('ado:remove-config', [z.looseObject({ projectId: z.string() })], async (_event, args) => {
    ConnectionConfigService.removeAdoConfig(args.projectId);
    return { success: true };
  });

  handle(
    'ado:search-work-items',
    [z.looseObject({ query: z.string(), projectId: z.string() })],
    async (_event, args) => {
      const config = ConnectionConfigService.getAdoConfig(args.projectId);
      if (!config) return { success: false, error: 'Azure DevOps not configured' };
      const items = await AzureDevOpsService.searchWorkItems(config, args.query);
      return { success: true, data: items };
    },
  );
}
