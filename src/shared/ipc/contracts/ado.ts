import { z } from 'zod';
import type { AdoConnection, AdoTokenKept, AzureDevOpsWorkItem } from '../../ado';
import { invoke, returns, type DomainContract } from './define';

const projectId = z.string();

/** `AzureDevOpsConfig`. A blank `pat` means the project's saved one. */
const adoConfigSchema = z.object({
  // The PAT goes to this host: https only, checked here, not just in the form.
  organizationUrl: z.url({ protocol: /^https$/ }),
  project: z.string(),
  pat: z.string(),
});

/** Azure DevOps work-item search, linking and config. PRs go through prReview. */
export const adoContract = {
  /** Whether Dash has a credential for the project's Azure DevOps: a saved
   *  PAT, or the Azure CLI's login. `afresh` asks az again, past its cache. */
  'ado:checkConfigured': invoke([projectId, z.boolean().optional()], returns<boolean>()),
  /** The Entra tenant of the organization the project's remote is on, when
   *  Dash reaches it through the Azure CLI: what `az login --tenant` takes. */
  'ado:azTenant': invoke([projectId], returns<string | null>()),
  'ado:testConnection': invoke([adoConfigSchema, projectId], returns<boolean>()),
  'ado:saveConfig': invoke(
    [adoConfigSchema, projectId],
    returns<Exclude<AdoTokenKept, 'unreadable'>>(),
  ),
  'ado:getConfig': invoke([projectId], returns<AdoConnection | null>()),
  /** False on a dev run on the installed app's data: the connections are the installed Dash's to change. */
  'ado:connectionsWritable': invoke([], returns<boolean>()),
  'ado:removeConfig': invoke([projectId]),
  /** Work items matching `query` (the first argument) of the project; a failed search answers
   *  the PR listings' codes (`connectionNeededFor`). */
  'ado:searchWorkItems': invoke([z.string(), projectId], returns<AzureDevOpsWorkItem[]>()),
} satisfies DomainContract<'ado'>;
