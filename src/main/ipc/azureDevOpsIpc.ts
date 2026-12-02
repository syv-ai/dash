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
    [z.looseObject({ projectId: z.string(), afresh: z.boolean().optional() })],
    async (_event, args) => {
      if (args.afresh) AzureDevOpsService.forgetCliAnswers();
      const access = accessOf(args.projectId);
      return { success: true, data: !!access && (await AzureDevOpsService.hasCredential(access)) };
    },
  );

  handle('ado:az-tenant', [z.looseObject({ projectId: z.string() })], async (_event, args) => {
    const access = accessOf(args.projectId);
    return {
      success: true,
      data: access?.auth.kind === 'az' ? await AzureDevOpsService.tenantOf(access) : null,
    };
  });

  handle(
    'ado:test-connection',
    [z.looseObject({ config: adoConfigSchema, projectId: z.string() })],
    async (_event, args) => {
      const { organizationUrl, project, pat } = ConnectionConfigService.withSavedPat(
        args.config,
        args.projectId,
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
      const access = accessOf(args.projectId);
      if (!access) throw new IpcError('Azure DevOps not configured', 'UNAVAILABLE');
      const items = await AzureDevOpsService.searchWorkItems(access, args.query);
      return { success: true, data: items };
    },
  );
}
