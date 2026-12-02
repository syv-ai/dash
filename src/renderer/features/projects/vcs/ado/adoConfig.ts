/**
 * A project's Azure DevOps connection as main holds it, keyed by the project,
 * without its PAT, which never leaves main: a blank token field means the
 * saved one. The form's draft is seeded from this key only, so the previous
 * project's organisation can never be saved to another. Dash writes it only
 * through save and remove, which update the cache too; an edit to main's
 * config.json from outside Dash shows on the next read.
 */
import type { AdoConnection, AdoTokenKept, AzureDevOpsConfig } from '@shared/types';
import { createResource, ipc, unwrap, useResource, type ResourceState } from '@renderer/platform';
import { forgeConnectionChanged } from '@renderer/features/review';

export const adoConfig = createResource<string, AdoConnection | null>({
  name: 'adoConfig',
  key: (projectId) => projectId,
  fetch: async (projectId) => unwrap(await ipc().adoGetConfig(projectId)),
});

/** Whether this run may change connections: false on a dev run on the
 *  installed app's data (`--real-data`), which leaves them to the installed Dash. One key. */
export const adoConnectionsWritable = createResource<'app', boolean>({
  name: 'adoConnectionsWritable',
  key: () => 'app',
  fetch: async () => unwrap(await ipc().adoConnectionsWritable()),
});

/** `adoConnectionsWritable` as the form and dialog read it: undefined until
 *  main answers, and a failed answer as no, since a save could then reach the
 *  installed app's tokens. */
export function useAdoConnectionsWritable(): boolean | undefined {
  const { status, data } = useResource(adoConnectionsWritable, 'app');
  return status === 'error' ? false : data;
}

export interface AdoDraft {
  orgUrl: string;
  project: string;
  /** A connection is saved. */
  configured: boolean;
}

/** What the form starts from: the key's config, or empty while it loads or when there is none. */
function adoDraft(config: AdoConnection | null | undefined): AdoDraft {
  return config
    ? { orgUrl: config.organizationUrl, project: config.project, configured: true }
    : { orgUrl: '', project: '', configured: false };
}

/**
 * The connection form for `projectId`, from its key's read of the config
 * (`keepPrevious` off): the key its fields mount under, so they start again
 * for another project and once more when the config lands, and the draft
 * they start from (#135).
 */
export function adoForm(
  projectId: string,
  config: Pick<ResourceState<AdoConnection | null>, 'status' | 'data'>,
): { key: string; initial: AdoDraft } {
  const settled = config.status === 'ready' || config.status === 'error';
  return { key: `${projectId}\0${settled}`, initial: adoDraft(config.data) };
}

/** Saves the connection (a blank `pat` keeps the saved one); resolves to where its token is kept. */
export async function saveAdoConfig(
  projectId: string,
  config: AzureDevOpsConfig,
): Promise<AdoTokenKept> {
  const tokenKept = unwrap(await ipc().adoSaveConfig(config, projectId));
  adoConfig.set(projectId, {
    organizationUrl: config.organizationUrl,
    project: config.project,
    tokenKept,
  });
  forgeConnectionChanged(projectId);
  return tokenKept;
}

export async function removeAdoConfig(projectId: string): Promise<void> {
  unwrap(await ipc().adoRemoveConfig(projectId));
  adoConfig.set(projectId, null);
  forgeConnectionChanged(projectId);
}

const KEPT: Record<AdoTokenKept, string> = {
  keychain: 'Connected.',
  session:
    'Connected. This system has no keychain, so Dash keeps the token until it quits. Enter it again next time you open Dash.',
  unreadable: "Dash can't read the saved token. Enter it again.",
};

/** Why a dev run on the installed app's data offers no save: what the form
 *  and the connect dialog say instead, by where the token stands. */
const READ_ONLY: Record<AdoTokenKept | 'none', string> = {
  keychain: "Connected. This dev run uses the installed Dash's data: change the connection there.",
  session: "Connected. This dev run uses the installed Dash's data: change the connection there.",
  unreadable:
    "This dev build can't read the token the installed Dash saved, and doesn't change its connections. If it doesn't work there either, reconnect in the installed Dash.",
  none: "This dev run uses the installed Dash's data and doesn't change its connections. Connect in the installed Dash.",
};

/** The read-only line for a dev run on the installed app's data. */
export const adoReadOnlyLine = (tokenKept: AdoTokenKept | undefined): string =>
  READ_ONLY[tokenKept ?? 'none'];

/** Whether main holds a token it can use, which a blank token field keeps. */
export const hasSavedToken = (tokenKept: AdoTokenKept | undefined): boolean =>
  tokenKept === 'keychain' || tokenKept === 'session';

/** The form's line on a saved connection: where its token is kept. */
export const adoKeptLine = (tokenKept: AdoTokenKept): string => KEPT[tokenKept];
