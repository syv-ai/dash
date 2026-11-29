import { ipc, unwrap } from '@renderer/platform';

/** The new-task dialog's issue search: GitHub issues of the project's remote. */
export const queryGithubIssues = async (projectPath: string, query: string) =>
  unwrap(await ipc().githubSearchIssues(projectPath, query)) ?? [];

/** The new-task dialog's work item search, over the project's Azure DevOps connection. */
export const queryAdoWorkItems = async (projectId: string, query: string) =>
  unwrap(await ipc().adoSearchWorkItems(query, projectId)) ?? [];
