import { caught } from '@shared/caught';
import type { ProjectDefaultBranch } from '@shared/git';
import { getCurrentBranch, GIT_LOCAL_TIMEOUT_MS, runGit } from '@main/services/git';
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
  } catch (err) {
    caught('projectDefaultBranch.originHead', err);
    return null;
  }
}

/**
 * The default branch the project names: its configured base ref, else origin's
 * HEAD. Null when it names none. PR detection asks this one: for a task in the
 * project's own folder the checked-out branch is the task's branch, and counting
 * it as the default would hide that branch's PRs.
 */
export async function declaredDefaultBranch(
  projectPath: string,
): Promise<ProjectDefaultBranch | null> {
  const configured = loadWorkspaceConfig(projectPath)?.taskDefaults?.baseRef;
  if (configured) return fromRef(configured);
  const head = await originHead(projectPath);
  return head ? fromRef(head) : null;
}

/**
 * The project's default branch (`ProjectDefaultBranch`), the one rule worktree
 * creation and New task's preselect share: the declared one, else the
 * checked-out branch. Offline, so it never waits on origin; null on a detached
 * HEAD with nothing else to go on.
 */
export async function projectDefaultBranch(
  projectPath: string,
): Promise<ProjectDefaultBranch | null> {
  const declared = await declaredDefaultBranch(projectPath);
  if (declared) return declared;
  const checkedOut = await getCurrentBranch(projectPath);
  return checkedOut ? { name: checkedOut, ref: checkedOut } : null;
}
