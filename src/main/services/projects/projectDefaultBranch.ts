import type { ProjectDefaultBranch } from '@shared/git';
import { GIT_LOCAL_TIMEOUT_MS, GitService, runGit } from '@main/services/git';
import { loadWorkspaceConfig } from './workspaceConfig';

const ORIGIN = 'origin/';

const fromRef = (ref: string): ProjectDefaultBranch => ({
  name: ref.startsWith(ORIGIN) ? ref.slice(ORIGIN.length) : ref,
  ref,
});

/** origin's HEAD branch as the last clone or fetch recorded it (`origin/main`); never asks the remote. */
async function originHead(projectPath: string): Promise<string | null> {
  try {
    const out = await runGit(
      projectPath,
      ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'],
      GIT_LOCAL_TIMEOUT_MS,
    );
    return out.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The project's default branch (`ProjectDefaultBranch`), the one rule worktree
 * creation, New task's preselect and PR detection share. Offline, so it never
 * waits on origin; null on a detached HEAD with nothing else to go on.
 */
export async function projectDefaultBranch(
  projectPath: string,
): Promise<ProjectDefaultBranch | null> {
  const configured = loadWorkspaceConfig(projectPath)?.taskDefaults?.baseRef;
  if (configured) return fromRef(configured);
  const head = await originHead(projectPath);
  if (head) return fromRef(head);
  const checkedOut = await GitService.getBranch(projectPath);
  return checkedOut ? { name: checkedOut, ref: checkedOut } : null;
}
