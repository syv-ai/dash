import { ipc } from '@renderer/platform';

/** The new-task dialog's issue search: GitHub issues of the project's remote. */
export const queryGithubIssues = (projectPath: string, query: string) =>
  ipc().githubSearchIssues(projectPath, query);

/** The new-task dialog's work item search, over the project's Azure DevOps connection. */
export const queryAdoWorkItems = (projectId: string, query: string) =>
  ipc().adoSearchWorkItems(query, projectId);
