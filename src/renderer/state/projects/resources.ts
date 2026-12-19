/**
 * What the New task dialog reads of a project before it opens, so it paints at
 * its final layout: projectsModule warms them for the active project.
 */
import type { KnownBranches } from '@shared/git';
import { createResource, ipc, request, unwrap } from '@renderer/platform';

/** The branches a checkout already knows (local refs, no fetch) and the project's default, by its path. */
export const knownBranches = createResource<string, KnownBranches>({
  name: 'knownBranches',
  key: (path) => path,
  fetch: async (path) => unwrap(await ipc().gitListKnownBranches(path)),
});

const readAdo = async (projectId: string, afresh: boolean): Promise<boolean> =>
  !!(await request('ado:checkConfigured', projectId, afresh));

/** Whether Dash has a credential for the project's Azure DevOps (a saved PAT, or the Azure CLI's login), by project id. */
export const adoConfigured = createResource<string, boolean>({
  name: 'adoConfigured',
  key: (projectId) => projectId,
  fetch: (projectId) => readAdo(projectId, false),
});

/** Whether gh has a login for its default host. Main never answers from a cache (`gh auth token`, a process spawn). */
export const ghLogin = createResource<'app', boolean>({
  name: 'ghLogin',
  key: (app) => app,
  fetch: async () => !!(await request('github:checkAvailable')),
});

/** Ask az again, past main's cache: the person says they signed in. A failure keeps the last answer. */
export async function recheckAdo(projectId: string): Promise<void> {
  await adoConfigured.refresh(projectId, (id) => readAdo(id, true)).catch(() => {});
}

/** Ask gh again: the person says they signed in. A failure keeps the last answer. */
export async function recheckGh(): Promise<void> {
  await ghLogin.refresh('app').catch(() => {});
}
