/**
 * What the project dialogs ask main to do. The new-project steps throw with
 * main's error, which the dialog shows inline; the others reload the list.
 */
import type { Project } from '@shared/types';
import { ipc, request, toast, unwrap } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';

/** Save a folder on disk as a project, with git as detected; resolves with its id. */
export async function addProjectFolder(path: string, name: string): Promise<string> {
  const git = await ipc().invoke('git:detect', path);
  const info = git.success ? git.data : null;
  const saved = await ipc().invoke('project:save', {
    name,
    path,
    isGitRepo: info?.isGitRepo ?? false,
    gitRemote: info?.remote ?? null,
    gitBranch: info?.branch ?? null,
  });
  return unwrap(saved).id;
}

/** Create an empty folder (with git if asked); resolves with its path. */
export async function createEmptyFolder(options: {
  parentDir: string;
  name: string;
  initGit: boolean;
}): Promise<string> {
  return (await request('project:createEmpty', options)).path;
}

/** Clone a repository into `parentDir`; resolves with the clone's path. */
export async function cloneRepo(options: { url: string; parentDir: string }): Promise<string> {
  return (await request('project:clone', options)).path;
}

/** Read a project's git facts again (after `git init`) and reload the list.
 *  Never rejects: the task dialog fires it and moves on. */
export async function refreshProjectGit(project: Project): Promise<void> {
  try {
    const git = await ipc().invoke('git:detect', project.path);
    const info = git.success ? git.data : null;
    const saved = await ipc().invoke('project:save', {
      id: project.id,
      name: project.name,
      path: project.path,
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
    await request('project:save', { id: project.id, name, path: project.path });
  } catch (error) {
    toast.failure('Couldn’t rename the project', error);
    return false;
  }
  await useProjects.getState().loadProjects();
  return true;
}
