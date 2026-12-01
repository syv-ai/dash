import { ipc, unwrap } from '@renderer/platform';
import { useGit } from '@renderer/features/git';
import { useProjects } from '@renderer/state/projects';

/** The new-task dialog's issue search: GitHub issues of the project's remote. */
export const queryGithubIssues = async (projectPath: string, query: string) =>
  unwrap(await ipc().githubSearchIssues(projectPath, query)) ?? [];

/** The new-task dialog's work item search, over the project's Azure DevOps connection. */
export const queryAdoWorkItems = async (projectId: string, query: string) =>
  unwrap(await ipc().adoSearchWorkItems(query, projectId)) ?? [];

// What a task row or menu does, as module functions: a list gets the same
// callbacks on every render.
const projectsStore = () => useProjects.getState();

/** A person picked the task: select it and its project. */
export const selectTask = (projectId: string, taskId: string): void =>
  projectsStore().selectTask(projectId, taskId);
export const closeTask = (id: string): void => void projectsStore().closeTask(id);
export const archiveTask = (id: string): void => void projectsStore().archiveTask(id);
export const restoreTask = (id: string): void => void projectsStore().restoreTask(id);

/** Show `projectId`'s commit graph, making it the active project first. */
export const showCommitGraph = (projectId: string): void => {
  projectsStore().setActiveProject(projectId);
  useGit.getState().setShowCommitGraph(true);
};
