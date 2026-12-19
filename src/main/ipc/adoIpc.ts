import { adoContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { IpcError } from './validate';
import { DatabaseService } from '@main/db';
import {
  connectionConfigService,
  getAdoTenant,
  forgetAdoCliAnswers,
  hasAdoCredential,
  searchAdoWorkItems,
  testAdoConnection,
} from '@main/services/forge';

/** How Dash reaches the project's Azure DevOps (`getAdoAccess`, from its remote). */
function accessOf(projectId: string) {
  const remote = DatabaseService.getProjects().find((p) => p.id === projectId)?.gitRemote ?? null;
  return connectionConfigService.getAdoAccess(projectId, remote);
}

export function registerAdoIpc(): void {
  implement(adoContract, {
    'ado:connectionsWritable': () => connectionConfigService.writable(),

    'ado:checkConfigured': async (_event, projectId, afresh) => {
      if (afresh) forgetAdoCliAnswers();
      const access = accessOf(projectId);
      return !!access && (await hasAdoCredential(access));
    },

    'ado:azTenant': async (_event, projectId) => {
      const access = accessOf(projectId);
      return access?.auth.kind === 'az' ? await getAdoTenant(access) : null;
    },

    'ado:testConnection': async (_event, config, projectId) => {
      const { organizationUrl, project, pat } = connectionConfigService.withSavedPat(
        config,
        projectId,
      );
      // A failure rejects with a message naming what to fix (PAT, project, network).
      await testAdoConnection({
        organizationUrl,
        project,
        auth: { kind: 'pat', pat },
      });
      return true;
    },

    'ado:saveConfig': (_event, config, projectId) =>
      connectionConfigService.saveAdoConfig(config, projectId),
    'ado:getConfig': (_event, projectId) => connectionConfigService.getAdoConnection(projectId),
    'ado:removeConfig': (_event, projectId) => connectionConfigService.removeAdoConfig(projectId),

    'ado:searchWorkItems': (_event, query, projectId) => {
      const access = accessOf(projectId);
      if (!access) throw new IpcError('Azure DevOps not configured', 'UNAVAILABLE');
      return searchAdoWorkItems(access, query);
    },
  });
}
