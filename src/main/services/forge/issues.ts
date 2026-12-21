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

/**
 * `items`, picked from a listing, as a task links them: each work item read
 * again by its id, as a listing holds none of its text. So a work item links
 * with its text as main read it, in Markdown, whatever the caller sent.
 */
export function readLinkedItems(project: ForgeProject, items: LinkedItem[]): Promise<LinkedItem[]> {
  return Promise.all(
    items.map(async (item) => {
      if (item.provider !== 'ado') return item;
      const read = await getLinkedIssue(project, item.id);
      if (read.provider !== 'ado') {
        throw new IpcError("This project's work items aren't on Azure DevOps", 'VALIDATION');
      }
      return read;
    }),
  );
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
