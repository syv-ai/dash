/**
 * A project's Azure DevOps connection as main holds it, keyed by the project
 * (`''`: none named). The form's draft is seeded from this key only, so the
 * previous project's organisation and PAT can never be saved to another.
 * Written through on save and remove: nothing else changes it.
 */
import type { AzureDevOpsConfig } from '@shared/types';
import { createResource, ipc, unwrap } from '@renderer/platform';

export const adoConfig = createResource<string, AzureDevOpsConfig | null>({
  name: 'adoConfig',
  key: (projectId) => projectId,
  fetch: async (projectId) => unwrap(await ipc().adoGetConfig(projectId || undefined)) ?? null,
});

export interface AdoDraft {
  orgUrl: string;
  project: string;
  pat: string;
  /** A connection is saved. */
  configured: boolean;
}

/** What the form starts from: the key's config, or empty while it loads or when there is none. */
export function adoDraft(config: AzureDevOpsConfig | null | undefined): AdoDraft {
  return config
    ? { orgUrl: config.organizationUrl, project: config.project, pat: config.pat, configured: true }
    : { orgUrl: '', project: '', pat: '', configured: false };
}

export async function saveAdoConfig(projectId: string, config: AzureDevOpsConfig): Promise<void> {
  unwrap(await ipc().adoSaveConfig(config, projectId || undefined));
  adoConfig.set(projectId, config);
}

export async function removeAdoConfig(projectId: string): Promise<void> {
  unwrap(await ipc().adoRemoveConfig(projectId || undefined));
  adoConfig.set(projectId, null);
}
