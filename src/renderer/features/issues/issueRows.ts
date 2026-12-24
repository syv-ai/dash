import {
  searchedIssueId,
  type IssueFilter,
  type IssuePage,
  type IssuePhase,
  type IssueSummary,
} from '@shared/issues';
import type { ConnectionNeeded, ForgeCapabilities } from '@shared/pr';
import { FORGE_CAPABILITIES, forgeCapabilitiesFor } from '@shared/forgeCapabilities';
import type { LinkedItem, Project } from '@shared/types';
import { errorText } from '@renderer/lib';
import type { ResourceState, SearchState } from '@renderer/platform';
import type { IssuesListed } from './issueStore';

/** What the project's forge calls what the view lists: GitHub's issues, Azure DevOps' work items. */
export type IssueKind = ForgeCapabilities['linkedItems'];

/** The view's one name on every forge, never "Tasks": that word is Dash's own tasks'. */
export const ISSUES_VIEW = 'Issues';

/** The forge's own words for what the view lists. */
export interface IssueWords {
  /** One of them, in running text. */
  one: string;
  /** Several, in running text. */
  many: string;
}

export const ISSUE_WORDS: Record<IssueKind, IssueWords> = {
  issues: { one: 'issue', many: 'issues' },
  workItems: { one: 'work item', many: 'work items' },
};

/**
 * What the project's Issues view lists, or null when it has none: a folder
 * with git on a forge whose items a task links (signed in or not: the view
 * itself offers the sign-in). The one rule the tab and the view's leaving read.
 */
export function selectIssueKind(
  s: { projects: readonly Pick<Project, 'id' | 'isGitRepo' | 'gitRemote'>[] },
  projectId: string,
): IssueKind | null {
  const project = s.projects.find((p) => p.id === projectId);
  if (!project?.isGitRepo) return null;
  return forgeCapabilitiesFor(project.gitRemote)?.linkedItems ?? null;
}

/**
 * An issue as its row shows it: what the forge listed of it, or else what the
 * task's link kept, which leaves out its state (a work item's link holds the
 * one it had when linked, long gone by now), people, date and PRs.
 */
export interface IssueRow extends Omit<IssueSummary, 'state' | 'phase' | 'createdAt'> {
  /** Null while only the link is known, as `phase` and `createdAt` are. */
  state: string | null;
  phase: IssuePhase | null;
  createdAt: string | null;
  /** Linked to the task with its text: one Dash couldn't read when it linked it is offered to link again. */
  linked: boolean;
  /** A linked item the forge answered without: its card reads it by itself (`readRow`). */
  unlisted: boolean;
}

/** Whether `item` is linked with its text. */
const withText = (item: LinkedItem): boolean => !(item.provider === 'ado' && item.textUnread);

/** A task's linked item as a row, from the link alone. */
function linkedRow(item: LinkedItem, unlisted: boolean): IssueRow {
  const common = {
    id: item.id,
    title: item.title,
    url: item.url,
    state: null,
    phase: null,
    stateColor: null,
    author: null,
    assignees: [],
    createdAt: null,
    pullRequests: null,
    linked: withText(item),
    unlisted,
  };
  // A link keeps its labels' names alone.
  const named = (names: string[] | undefined) =>
    (names ?? []).map((name) => ({ name, color: null }));
  return item.provider === 'github'
    ? { ...common, provider: 'github', labels: named(item.labels) }
    : { ...common, provider: 'ado', kind: item.type || undefined, labels: named(item.tags) };
}

/** An unlisted row once its card has read the item; until then, or listed, as it is. */
export function readRow(row: IssueRow, read: IssueSummary | undefined): IssueRow {
  return row.unlisted && read ? { ...read, linked: row.linked, unlisted: true } : row;
}

/** The view's two groups: the task's linked items, then the rest listed. */
export interface IssueGroups {
  linked: IssueRow[];
  listed: IssueRow[];
}

/**
 * A page's items (`listed`, null until they are), each marked where the task
 * links it. `lead`, on the first page of the open items: the task's linked
 * items go first in a group of their own, each as the forge listed it where it
 * did, and leave the rest. Only the links of the project's forge (`kind`)
 * count: an id there names another item.
 */
export function issueGroups(
  kind: IssueKind,
  linkedItems: readonly LinkedItem[] | null,
  listed: readonly IssueSummary[] | null,
  lead: boolean,
): IssueGroups {
  const links = (linkedItems ?? []).filter(
    (item) => FORGE_CAPABILITIES[item.provider].linkedItems === kind,
  );
  const linkOf = new Map(links.map((item) => [item.id, item]));
  const rows = (listed ?? []).map((issue): IssueRow => {
    const link = linkOf.get(issue.id);
    return { ...issue, linked: link !== undefined && withText(link), unlisted: false };
  });
  if (!lead) return { linked: [], listed: rows };
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    linked: links.map((item) => byId.get(item.id) ?? linkedRow(item, listed !== null)),
    listed: rows.filter((row) => !linkOf.has(row.id)),
  };
}

/** What the view shows of a listing (the open items, or a search's). */
export type IssueListing =
  | { kind: 'loading' }
  /** The forge needs the person first: its CLI signed in, a token reconnected. */
  | { kind: 'connect'; unreachable: ConnectionNeeded }
  /** No listing yet, and the last ask failed. */
  | { kind: 'failed'; error: string }
  /** `error`: the last ask failed, the items staying as listed before. */
  | { kind: 'listed'; page: IssuePage; error: string | null };

/** A listing as read (`data`, undefined until the first answer) and why its last ask failed, if it did. */
export function issueListing(
  data: IssuesListed | undefined,
  failure: { error: unknown } | null,
): IssueListing {
  const error = failure && errorText(failure.error);
  if (data && 'unreachable' in data) return { kind: 'connect', unreachable: data.unreachable };
  if (data) return { kind: 'listed', page: data, error };
  return error === null ? { kind: 'loading' } : { kind: 'failed', error };
}

/**
 * What the view lists: a search's matches while it is `searching`, else the
 * project's. A search's answer to an earlier query or page (`placeholder`)
 * reads as loading, never as the one asked.
 */
export function shownListing(
  searching: boolean,
  open: Pick<ResourceState<IssuesListed>, 'data' | 'status' | 'error'>,
  found: SearchState<IssuesListed>,
): IssueListing {
  if (!searching) {
    return issueListing(open.data, open.status === 'error' ? { error: open.error } : null);
  }
  const data = found.placeholder ? undefined : found.data;
  return issueListing(data, found.error === undefined ? null : { error: found.error });
}

/** The state every match of a search is in: a work item's number finds it in any, whatever the filter. */
export const matchedState = (
  kind: IssueKind,
  query: string,
  state: IssueFilter['state'],
): IssueFilter['state'] =>
  kind === 'workItems' && searchedIssueId(query) !== null ? 'all' : state;

/** How many items a listing has, on every page, in the `state` listed; past what the forge's pages reach, as "1,000+". */
export function listedCount(
  words: IssueWords,
  { total, capped }: Pick<IssuePage, 'total' | 'capped'>,
  state: IssueFilter['state'],
): string {
  const noun = total === 1 ? words.one : words.many;
  const count = `${total.toLocaleString('en')}${capped ? '+' : ''}`;
  return `${count} ${state === 'all' ? '' : `${state} `}${noun}`;
}
