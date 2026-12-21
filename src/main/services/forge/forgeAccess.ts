import type { Project } from '@shared/types';
import { providerForRemote } from '@shared/urls';
import { IpcError } from '@main/utils/errors';
import type { AdoAccess } from './adoApi';
import { connectionConfigService } from './ConnectionConfigService';
import { AdoTokenUnreadableError } from './forgeErrors';

/** A project whose forge Dash can't reach: no remote, or a forge it has no client for. */
export class UnsupportedForgeError extends IpcError {
  constructor() {
    super("This project's remote isn't on GitHub or Azure DevOps", 'UNAVAILABLE');
    this.name = 'UnsupportedForgeError';
  }
}

/** How to reach a project's forge: gh in a checkout of it, or its Azure DevOps project. */
export type ForgeAccess =
  | { provider: 'github'; remote: string | null; cwd: string }
  | { provider: 'ado'; remote: string | null; access: AdoAccess };

/** What `forgeAccessFor` reads of a project. */
export type ForgeProject = Pick<Project, 'id' | 'path' | 'gitRemote'>;

export interface ForgeAccessOptions {
  /** The checkout gh runs in: a task's worktree; the project's own by default. */
  cwd?: string;
  /** The project's Azure DevOps access; `connectionConfigService`'s by default. */
  getAdoAccess?: (projectId: string, remote: string | null) => AdoAccess | null;
}

/**
 * The project's forge, from its remote, and what reaching it takes. Throws
 * `UnsupportedForgeError` on a remote Dash has no client for, and
 * `AdoTokenUnreadableError` when the project's saved PAT can't be read. The
 * one place a project's forge and credentials are resolved.
 */
export function forgeAccessFor(
  project: ForgeProject,
  {
    cwd = project.path,
    getAdoAccess = (id, remote) => connectionConfigService.getAdoAccess(id, remote),
  }: ForgeAccessOptions = {},
): ForgeAccess {
  const remote = project.gitRemote ?? null;
  const provider = providerForRemote(remote);
  if (provider === 'github') return { provider, remote, cwd };
  if (provider === 'ado') {
    const access = getAdoAccess(project.id, remote);
    if (!access) throw new AdoTokenUnreadableError();
    return { provider, remote, access };
  }
  throw new UnsupportedForgeError();
}
