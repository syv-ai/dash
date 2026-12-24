import type { AzureDevOpsWorkItem } from '@shared/ado';
import type { GithubIssue } from '@shared/github';
import type { IssueAsk, IssueDetail, IssueFilterOptions, IssuePage } from '@shared/issues';
import { linkedAdoWorkItem, linkedGithubIssue } from '@shared/taskContext';
import {
  providerName,
  type LinkedAdoWorkItem,
  type LinkedGithubIssue,
  type LinkedItem,
  type LinkedItemsShortfall,
} from '@shared/types';
import { connectionNeededFor } from '@shared/forgeConnection';
import { githubCliHost } from '@shared/urls';
import { IpcError } from '@main/utils/errors';
import { getAdoWorkItem, type AdoAccess } from './adoApi';
import {
  getAdoWorkItemDetail,
  listAdoWorkItems,
  readAdoIssueFilterOptions,
  searchAdoWorkItems,
} from './adoWorkItems';
import { forgeAccessFor, type ForgeProject } from './forgeAccess';
import { adoAuthFailure, githubCliFailure } from './forgeErrors';
import { getGithubCliStatus, getGithubIssue, searchGithubIssues } from './githubCli';
import {
  getGithubIssueDetail,
  listGithubIssues,
  readGithubIssueFilterOptions,
} from './githubIssues';

/** A read on the project's forge, its failure as the PR listings word it: a
 *  login to fix or the forge's own refusal, coded, rather than an exception.
 *  A project on a forge `read` has no read for is refused before any read. */
async function readIssues<T>(
  project: ForgeProject,
  read: { github?(cwd: string): Promise<T>; ado?(access: AdoAccess): Promise<T> },
): Promise<T> {
  const forge = forgeAccessFor(project);
  const reading = forge.provider === 'github' ? read.github?.(forge.cwd) : read.ado?.(forge.access);
  if (!reading) {
    throw new IpcError(
      `This project's issues are on ${providerName(forge.provider)}`,
      'UNAVAILABLE',
    );
  }
  try {
    return await reading;
  } catch (err) {
    throw forge.provider === 'github'
      ? await githubCliFailure(err, () => getGithubCliStatus(githubCliHost(forge.remote)))
      : adoAuthFailure(err);
  }
}

/** A page of the project's issues or work items, as asked. */
export function listIssues(project: ForgeProject, ask: IssueAsk): Promise<IssuePage> {
  return readIssues(project, {
    github: (cwd) => listGithubIssues(cwd, ask),
    ado: (access) => listAdoWorkItems(access, ask),
  });
}

/** What the project's issues or work items can be filtered by. */
export function getIssueFilterOptions(project: ForgeProject): Promise<IssueFilterOptions> {
  return readIssues(project, {
    github: readGithubIssueFilterOptions,
    ado: readAdoIssueFilterOptions,
  });
}

/** The GitHub issues matching `query` (the recent open ones for `''`), as the new-task dialog picks them. */
export function searchProjectGithubIssues(
  project: ForgeProject,
  query: string,
): Promise<GithubIssue[]> {
  return readIssues(project, { github: (cwd) => searchGithubIssues(cwd, query) });
}

/** The work items matching `query` (the open ones for `''`), as the new-task dialog picks them. */
export function searchProjectAdoWorkItems(
  project: ForgeProject,
  query: string,
): Promise<AzureDevOpsWorkItem[]> {
  return readIssues(project, { ado: (access) => searchAdoWorkItems(access, query) });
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

/** Refusals that say a work item isn't the project's: not there, of another project, or on a forge the project isn't. */
const NOT_THE_PROJECTS: ReadonlySet<string> = new Set(['NOT_FOUND', 'UNAVAILABLE']);

/** How a picked item links: as read (a GitHub issue as sent), as listed without its text, or not at all. */
type Linking = { kind: 'read' | 'unread'; link: LinkedItem } | { kind: 'refused'; id: number };

/**
 * `items`, picked from a listing, as a task links them: each work item read
 * again by its id, as a listing holds none of its text. So a work item links
 * with its text as main read it, in Markdown, whatever the caller sent; one
 * that can't be read (an outage, a timeout, another refusal) links as listed
 * without its text, and one that isn't the project's is left out. A
 * connection to fix (a token, a CLI login) rejects with it. A GitHub issue
 * links as sent.
 */
export async function readLinkedItems(
  project: ForgeProject,
  items: LinkedItem[],
): Promise<{ items: LinkedItem[] } & LinkedItemsShortfall> {
  const outcomes = await Promise.all(items.map((item) => linking(project, item)));
  return {
    items: outcomes.flatMap((o) => (o.kind === 'refused' ? [] : [o.link])),
    unread: outcomes.flatMap((o) => (o.kind === 'unread' ? [o.link.id] : [])),
    refused: outcomes.flatMap((o) => (o.kind === 'refused' ? [o.id] : [])),
  };
}

async function linking(project: ForgeProject, item: LinkedItem): Promise<Linking> {
  if (item.provider !== 'ado') return { kind: 'read', link: item };
  try {
    const link = await readIssues<LinkedItem>(project, {
      ado: (access) => getLinkedAdoWorkItem(access, item.id),
    });
    return { kind: 'read', link };
  } catch (err) {
    if (!(err instanceof IpcError)) return { kind: 'unread', link: unreadLink(item) };
    // A connection to fix fails the whole link, so its caller can offer the fix.
    if (connectionNeededFor(err.code)) throw err;
    if (NOT_THE_PROJECTS.has(err.code)) return { kind: 'refused', id: item.id };
    return { kind: 'unread', link: unreadLink(item) };
  }
}

/** A work item as its listing gave it, with none of the text the caller sent: main read none of it. */
function unreadLink(item: LinkedAdoWorkItem): LinkedAdoWorkItem {
  const { id, title, url, type, state, tags } = item;
  return { provider: 'ado', id, title, url, type, state, tags, textUnread: true };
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
