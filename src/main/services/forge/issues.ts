import type { AzureDevOpsWorkItem } from '@shared/ado';
import type { GithubIssue } from '@shared/github';
import type { IssueDetail, IssueSummary } from '@shared/issues';
import { linkedAdoWorkItem, linkedGithubIssue } from '@shared/taskContext';
import type { LinkedAdoWorkItem, LinkedGithubIssue, LinkedItem } from '@shared/types';
import { githubCliHost } from '@shared/urls';
import { IpcError } from '@main/utils/errors';
import {
  adoIssueSummary,
  getAdoWorkItem,
  getAdoWorkItemDetail,
  searchAdoWorkItems,
  type AdoAccess,
} from './adoApi';
import { forgeAccessFor, type ForgeProject } from './forgeAccess';
import { adoAuthFailure, githubCliFailure } from './forgeErrors';
import {
  getGithubCliStatus,
  getGithubIssue,
  getGithubIssueDetail,
  githubIssueSummary,
  searchGithubIssues,
} from './githubCli';

/** A read on the project's forge, its failure as the PR listings word it: a
 *  login to fix or the forge's own refusal, coded, rather than an exception. */
async function readIssues<T>(
  project: ForgeProject,
  read: { github(cwd: string): Promise<T>; ado(access: AdoAccess): Promise<T> },
): Promise<T> {
  const forge = forgeAccessFor(project);
  try {
    return forge.provider === 'github'
      ? await read.github(forge.cwd)
      : await read.ado(forge.access);
  } catch (err) {
    throw forge.provider === 'github'
      ? await githubCliFailure(err, () => getGithubCliStatus(githubCliHost(forge.remote)))
      : adoAuthFailure(err);
  }
}

/** The project's open issues or work items, or those matching `query`. */
export function listIssues(project: ForgeProject, query: string): Promise<IssueSummary[]> {
  return readIssues(project, {
    github: async (cwd) => (await searchGithubIssues(cwd, query)).map(githubIssueSummary),
    ado: async (access) => (await searchAdoWorkItems(access, query)).map(adoIssueSummary),
  });
}

/** The read for a forge the project isn't on, where a caller names one forge. */
function notOn(forge: string): () => Promise<never> {
  return () => Promise.reject(new IpcError(`This project isn't on ${forge}`, 'UNAVAILABLE'));
}

/** The GitHub issues matching `query` (the recent open ones for `''`), as the new-task dialog picks them. */
export function searchProjectGithubIssues(
  project: ForgeProject,
  query: string,
): Promise<GithubIssue[]> {
  return readIssues(project, {
    github: (cwd) => searchGithubIssues(cwd, query),
    ado: notOn('GitHub'),
  });
}

/** The work items matching `query` (the open ones for `''`), as the new-task dialog picks them. */
export function searchProjectAdoWorkItems(
  project: ForgeProject,
  query: string,
): Promise<AzureDevOpsWorkItem[]> {
  return readIssues(project, {
    github: notOn('Azure DevOps'),
    ado: (access) => searchAdoWorkItems(access, query),
  });
}

/** One of the project's issues or work items, with its text and newest comments. */
export function getIssue(project: ForgeProject, id: number): Promise<IssueDetail> {
  return readIssues(project, {
    github: (cwd) => getGithubIssueDetail(cwd, id),
    ado: (access) => getAdoWorkItemDetail(access, id),
  });
}

/** One of the project's issues or work items as a task links it. */
export function getLinkedIssue(project: ForgeProject, id: number): Promise<LinkedItem> {
  return readIssues<LinkedItem>(project, {
    github: (cwd) => getLinkedGithubIssue(cwd, id),
    ado: (access) => getLinkedAdoWorkItem(access, id),
  });
}

/** GitHub issue `number` of the repository at `cwd` as a task links it. */
export async function getLinkedGithubIssue(
  cwd: string,
  number: number,
): Promise<LinkedGithubIssue> {
  return linkedGithubIssue(await getGithubIssue(cwd, number));
}

/** Work item `id` as a task links it. */
export async function getLinkedAdoWorkItem(
  access: AdoAccess,
  id: number,
): Promise<LinkedAdoWorkItem> {
  return linkedAdoWorkItem(await getAdoWorkItem(access, id));
}
