import { handle } from './handle';
import { IpcError } from './validate';
import { z } from 'zod';
import { DatabaseService } from '@main/db';
import { AzureDevOpsService, ConnectionConfigService } from '@main/services/forge';

const adoConfigSchema = z.looseObject({
  // The PAT goes to this host: https only, checked here, not just in the form.
  organizationUrl: z.url({ protocol: /^https$/ }),
  project: z.string(),
  pat: z.string(),
});

/** How Dash reaches the project's Azure DevOps (`getAdoAccess`, from its remote). */
function accessOf(projectId: string) {
  const remote = DatabaseService.getProjects().find((p) => p.id === projectId)?.gitRemote ?? null;
  return ConnectionConfigService.getAdoAccess(projectId, remote);
}

export function registerAzureDevOpsIpc(): void {
  handle('ado:connections-writable', () => ({
    success: true,
    data: ConnectionConfigService.writable(),
  }));

  handle(
    'ado:check-configured',
    [z.string(), z.boolean().optional()],
    async (_event, projectId, afresh) => {
      if (afresh) AzureDevOpsService.forgetCliAnswers();
      const access = accessOf(projectId);
      return { success: true, data: !!access && (await AzureDevOpsService.hasCredential(access)) };
    },
  );

  handle('ado:az-tenant', [z.string()], async (_event, projectId) => {
    const access = accessOf(projectId);
    return {
      success: true,
      data: access?.auth.kind === 'az' ? await AzureDevOpsService.tenantOf(access) : null,
    };
  });

  handle(
    'ado:test-connection',
    [adoConfigSchema, z.string()],
    async (_event, config, projectId) => {
      const { organizationUrl, project, pat } = ConnectionConfigService.withSavedPat(
        config,
        projectId,
      );
      // A failure rejects with a message naming what to fix (PAT, project, network).
      await AzureDevOpsService.testConnection({
        organizationUrl,
        project,
        auth: { kind: 'pat', pat },
      });
      return { success: true, data: true };
    },
  );

  handle('ado:save-config', [adoConfigSchema, z.string()], async (_event, config, projectId) => {
    return { success: true, data: ConnectionConfigService.saveAdoConfig(config, projectId) };
  });

  handle('ado:get-config', [z.string()], async (_event, projectId) => {
    return { success: true, data: ConnectionConfigService.getAdoConnection(projectId) };
  });

  handle('ado:remove-config', [z.string()], async (_event, projectId) => {
    ConnectionConfigService.removeAdoConfig(projectId);
    return { success: true };
  });

  handle('ado:search-work-items', [z.string(), z.string()], async (_event, query, projectId) => {
    const access = accessOf(projectId);
    if (!access) throw new IpcError('Azure DevOps not configured', 'UNAVAILABLE');
    const items = await AzureDevOpsService.searchWorkItems(access, query);
    return { success: true, data: items };
  });
}
