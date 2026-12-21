import type { IssueDetail, IssueSummary } from '@shared/issues';
import { linkedAdoWorkItem, linkedGithubIssue } from '@shared/taskContext';
import type { LinkedAdoWorkItem, LinkedGithubIssue, LinkedItem, Project } from '@shared/types';
import { githubCliHost, providerForRemote } from '@shared/urls';
import { IpcError } from '@main/utils/errors';
import {
  adoIssueSummary,
  getAdoWorkItem,
  getAdoWorkItemDetail,
  searchAdoWorkItems,
  type AdoAccess,
} from './adoApi';
import { connectionConfigService } from './ConnectionConfigService';
import { adoAuthFailure, AdoTokenUnreadableError, githubCliFailure } from './forgeErrors';
import {
  getGithubCliStatus,
  getGithubIssue,
  getGithubIssueDetail,
  githubIssueSummary,
  searchGithubIssues,
} from './githubCli';

/** What the issue lookups need of a project. */
export type IssueProject = Pick<Project, 'id' | 'path' | 'gitRemote'>;

type IssueForge =
  | { provider: 'github'; cwd: string; remote: string | null }
  | { provider: 'ado'; access: AdoAccess };

/** Where the project's issues are: gh in its folder, or its Azure DevOps project. */
function issueForgeOf(project: IssueProject): IssueForge {
  const remote = project.gitRemote ?? null;
  const provider = providerForRemote(remote);
  if (provider === 'github') return { provider, cwd: project.path, remote };
  if (provider === 'ado') {
    const access = connectionConfigService.getAdoAccess(project.id, remote);
    if (!access) throw new AdoTokenUnreadableError();
    return { provider, access };
  }
  throw new IpcError("This project's remote isn't on GitHub or Azure DevOps", 'UNAVAILABLE');
}

/** A read on the project's forge, its failure as the PR listings word it: a
 *  login to fix or the forge's own refusal, coded, rather than an exception. */
async function readIssues<T>(
  project: IssueProject,
  read: { github(cwd: string): Promise<T>; ado(access: AdoAccess): Promise<T> },
): Promise<T> {
  const forge = issueForgeOf(project);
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
export function listIssues(project: IssueProject, query: string): Promise<IssueSummary[]> {
  return readIssues(project, {
    github: async (cwd) => (await searchGithubIssues(cwd, query)).map(githubIssueSummary),
    ado: async (access) => (await searchAdoWorkItems(access, query)).map(adoIssueSummary),
  });
}

/** One of the project's issues or work items, with its text and newest comments. */
export function getIssue(project: IssueProject, id: number): Promise<IssueDetail> {
  return readIssues(project, {
    github: (cwd) => getGithubIssueDetail(cwd, id),
    ado: (access) => getAdoWorkItemDetail(access, id),
  });
}

/** One of the project's issues or work items as a task links it. */
export function getLinkedIssue(project: IssueProject, id: number): Promise<LinkedItem> {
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
