/**
 * What the New task dialog reads of a project before it opens, so it paints at
 * its final layout.
 */
import { caught } from '@shared/caught';
import type { KnownBranches } from '@shared/git';
import type { Project } from '@shared/types';
import { createResource, request } from '@renderer/platform';

/** The branches a checkout already knows (local refs, no fetch) and the project's default, by its path. */
export const knownBranches = createResource<string, KnownBranches>({
  name: 'knownBranches',
  key: (path) => path,
  fetch: (path) => request('git:listKnownBranches', path),
});

const readAdo = async (projectId: string, afresh: boolean): Promise<boolean> =>
  !!(await request('ado:checkConfigured', projectId, afresh));

/** Whether Dash has a credential for the project's Azure DevOps (a saved PAT, or the Azure CLI's login), by project id. */
export const adoConfigured = createResource<string, boolean>({
  name: 'adoConfigured',
  key: (projectId) => projectId,
  fetch: (projectId) => readAdo(projectId, false),
});

/**
 * Read a project's ADO config and branches again, keeping what is known
 * meanwhile: as it becomes the active one, and as New task opens for it. The
 * refs the repo already knows: never a fetch, which the dialog does itself.
 */
export function warmNewTask({
  id,
  path,
  isGitRepo,
}: Pick<Project, 'id' | 'path' | 'isGitRepo'>): void {
  void adoConfigured.refresh(id);
  if (isGitRepo) void knownBranches.refresh(path);
}

/** Whether gh has a login for its default host. Main never answers from a cache (`gh auth token`, a process spawn). */
export const ghLogin = createResource<'app', boolean>({
  name: 'ghLogin',
  key: (app) => app,
  fetch: async () => !!(await request('github:checkAvailable')),
});

/** Ask az again, past main's cache: the person says they signed in. A failure keeps the last answer. */
export async function recheckAdo(projectId: string): Promise<void> {
  await adoConfigured
    .refresh(projectId, (id) => readAdo(id, true))
    .catch((err: unknown) => caught('projects.recheckAdo', err));
}

/** Ask gh again: the person says they signed in. A failure keeps the last answer. */
export async function recheckGh(): Promise<void> {
  await ghLogin.refresh('app').catch((err: unknown) => caught('projects.recheckGh', err));
}
