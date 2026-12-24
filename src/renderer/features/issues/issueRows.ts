import { ISSUE_LIST_LIMIT, type IssuePhase, type IssueSummary } from '@shared/issues';
import type { ConnectionNeeded, ForgeCapabilities } from '@shared/pr';
import { FORGE_CAPABILITIES, forgeCapabilitiesFor } from '@shared/forgeCapabilities';
import type { LinkedItem, Project } from '@shared/types';
import { errorText, plural } from '@renderer/lib';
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
 * The task's linked items first, each as the forge listed it where it did,
 * then the listed ones not linked. Only the links of the project's forge
 * (`kind`) count: an id there names another item. `open` is the project's open
 * items, null until listed: during a search, `listed` is only its matches.
 */
export function issueGroups(
  kind: IssueKind,
  linkedItems: readonly LinkedItem[] | null,
  listed: readonly IssueSummary[],
  open: readonly IssueSummary[] | null,
): IssueGroups {
  const byId = new Map([...(open ?? []), ...listed].map((issue) => [issue.id, issue]));
  const linked = (linkedItems ?? [])
    .filter((item) => FORGE_CAPABILITIES[item.provider].linkedItems === kind)
    .map((item) => {
      const fresh = byId.get(item.id);
      return fresh
        ? { ...fresh, linked: withText(item), unlisted: false }
        : linkedRow(item, open !== null);
    });
  const linkedIds = new Set(linked.map((row) => row.id));
  return {
    linked,
    listed: listed
      .filter((issue) => !linkedIds.has(issue.id))
      .map((issue) => ({ ...issue, linked: false, unlisted: false })),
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
  | { kind: 'listed'; issues: IssueSummary[]; error: string | null };

/** A listing as read (`data`, undefined until the first answer) and why its last ask failed, if it did. */
export function issueListing(
  data: IssuesListed | undefined,
  failure: { error: unknown } | null,
): IssueListing {
  const error = failure && errorText(failure.error);
  if (data && 'unreachable' in data) return { kind: 'connect', unreachable: data.unreachable };
  if (data) return { kind: 'listed', issues: data, error };
  return error === null ? { kind: 'loading' } : { kind: 'failed', error };
}

/**
 * What the view lists, and whether it lists a search's matches: those while
 * a search is asked, else the open items. A search's answer to an earlier
 * query (`placeholder`) reads as loading, never as the typed query's.
 */
export function shownListing(
  open: Pick<ResourceState<IssuesListed>, 'data' | 'status' | 'error'>,
  found: SearchState<IssuesListed>,
): { listing: IssueListing; searching: boolean } {
  const searching = found.busy || found.data !== undefined || found.error !== undefined;
  if (!searching) {
    return {
      listing: issueListing(open.data, open.status === 'error' ? { error: open.error } : null),
      searching,
    };
  }
  const data = found.placeholder ? undefined : found.data;
  const failure = found.error === undefined ? null : { error: found.error };
  return { listing: issueListing(data, failure), searching };
}

/**
 * How the view counts a listing of `count` items: a search's matches, or the
 * open ones, which at the forge's cap are only its newest, so it says so
 * rather than read as all there are.
 */
export function listedCount(words: IssueWords, count: number, searching: boolean): string {
  if (searching) return plural(count, words.one, words.many);
  return count >= ISSUE_LIST_LIMIT
    ? `Newest ${count} open ${words.many}`
    : plural(count, `open ${words.one}`, `open ${words.many}`);
}
