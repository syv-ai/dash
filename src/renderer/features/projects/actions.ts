/**
 * What the project dialogs ask main to do. The new-project steps throw with
 * main's error, which the dialog shows inline; the others reload the list.
 */
import type { Project } from '@shared/types';
import { ipc } from '@renderer/platform';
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

/** `git init` in a folder. */
export async function initGitIn(path: string): Promise<void> {
  const resp = await ipc().gitInit(path);
  if (!resp.success) throw new Error(resp.error || 'git init failed');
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
  const resp = await ipc().projectClone(options);
  if (!resp.success || !resp.data) throw new Error(resp.error || 'Clone failed');
  return resp.data.path;
}

/** Read a project's git facts again (after `git init` in it) and save them. */
export async function refreshProjectGit(project: Project): Promise<void> {
  const git = await ipc().detectGit(project.path);
  const info = git.success ? git.data : null;
  await ipc().saveProject({
    ...project,
    isGitRepo: info?.isGitRepo ?? true,
    gitRemote: info?.remote ?? null,
    gitBranch: info?.branch ?? null,
  });
  await useProjects.getState().loadProjects();
}

export async function renameProject(project: Project, name: string): Promise<void> {
  await ipc().saveProject({ ...project, name });
  await useProjects.getState().loadProjects();
}
