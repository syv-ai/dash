/**
 * What the project dialogs ask main to do. The new-project steps throw with
 * main's error, which the dialog shows inline; the others reload the list.
 */
import type { Project } from '@shared/types';
import { ipc, toast, unwrap } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';

/** Save a folder on disk as a project, with git as detected; resolves with its id. */
export async function addProjectFolder(path: string, name: string): Promise<string> {
  const git = await ipc().detectGit(path);
  const info = git.success ? git.data : null;
  const saved = await ipc().saveProject({
    name,
    path,
    isGitRepo: info?.isGitRepo ?? false,
    gitRemote: info?.remote ?? null,
    gitBranch: info?.branch ?? null,
  });
  if (!saved.success || !saved.data) throw new Error(saved.error || 'Couldn’t save the project');
  return saved.data.id;
}

/** Create an empty folder (with git if asked); resolves with its path. */
export async function createEmptyFolder(options: {
  parentDir: string;
  name: string;
  initGit: boolean;
}): Promise<string> {
  const resp = await ipc().projectCreateEmpty(options);
  if (!resp.success || !resp.data) throw new Error(resp.error || 'Couldn’t create the folder');
  return resp.data.path;
}

/** Clone a repository into `parentDir`; resolves with the clone's path. */
export async function cloneRepo(options: { url: string; parentDir: string }): Promise<string> {
  return unwrap(await ipc().projectClone(options)).path;
}

/** Read a project's git facts again (after `git init`) and reload the list.
 *  Never rejects: the task dialog fires it and moves on. */
export async function refreshProjectGit(project: Project): Promise<void> {
  try {
    const git = await ipc().detectGit(project.path);
    const info = git.success ? git.data : null;
    const saved = await ipc().saveProject({
      ...project,
      isGitRepo: info?.isGitRepo ?? true,
      gitRemote: info?.remote ?? null,
      gitBranch: info?.branch ?? null,
    });
    if (!saved.success) {
      toast.error(saved.error || 'Couldn’t save the project');
      return;
    }
    await useProjects.getState().loadProjects();
  } catch (err) {
    console.error('[projects] refreshing git failed', err);
    toast.error('Couldn’t save the project');
  }
}

/** Rename the project and reload the list. Never rejects: resolves false when
 *  main refused, which a toast has said. */
export async function renameProject(project: Project, name: string): Promise<boolean> {
  try {
    unwrap(await ipc().saveProject({ ...project, name }));
  } catch (error) {
    toast.failure('Couldn’t rename the project', error);
    return false;
  }
  await useProjects.getState().loadProjects();
  return true;
}
