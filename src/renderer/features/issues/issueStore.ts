/**
 * What Dash has read of a project's issues or work items, each a resource.
 * Nothing polls: the Issues view lists them as it shows, as its search
 * settles and on its refresh; an item's text as its row first expands.
 *
 * | resource      | key             | from main    |
 * | `issueList`   | project, query  | `issue:list` |
 * | `issueDetail` | project, id     | `issue:get`  |
 */
import { create } from 'zustand';
import type { IssueDetail, IssueSummary } from '@shared/issues';
import type { ConnectionNeeded } from '@shared/pr';
import { connectionNeededFor } from '@shared/forgeConnection';
import { addForgeLists, heldList } from '@renderer/features/review';
import {
  createResource,
  ipc,
  isAbortError,
  request,
  unwrap,
  type Resource,
  type Unsubscribe,
} from '@renderer/platform';

/** A project's open items (an empty query), or those matching the query. */
export interface IssueListKey {
  projectId: string;
  query: string;
}

/** One of a project's items. */
export interface IssueKey {
  projectId: string;
  id: number;
}

/** A listing: the items, newest first, or the fix the person has to make
 *  first (a forge CLI to sign in, a token to reconnect), as the PR lists hold it. */
export type IssuesListed = IssueSummary[] | { unreachable: ConnectionNeeded };

const listId = ({ projectId, query }: IssueListKey): string => `${projectId}\0${query}`;

/** Per project and query: its items (`IssuesListed`). */
export const issueList: Resource<IssueListKey, IssuesListed> = createResource({
  name: 'issueList',
  key: listId,
  // Listed again each time the view starts showing it, the last listing staying meanwhile.
  staleMs: 0,
  fetch: async (key) => {
    const reply = await ipc().invoke('issue:list', key);
    const unreachable = reply.success ? null : connectionNeededFor(reply.code);
    return unreachable ? { unreachable } : unwrap(reply);
  },
});

/** Per project item: its text and newest comments. */
export const issueDetail: Resource<IssueKey, IssueDetail> = createResource({
  name: 'issueDetail',
  key: ({ projectId, id }) => `${projectId}\0${id}`,
  fetch: (key) => request('issue:get', key),
});

/** An item's text, read now if Dash has none: a fetch superseded meanwhile (a refresh) is joined anew. */
export async function issueText(key: IssueKey): Promise<IssueDetail> {
  try {
    return await issueDetail.ensure(key);
  } catch (error) {
    if (isAbortError(error)) return issueText(key);
    throw error;
  }
}

/** List the project's items for `query` again, and the text of each item shown. */
export function refreshIssues(key: IssueListKey): void {
  void issueList.refresh(key);
  issueDetail.invalidate((item) => item.projectId === key.projectId);
}

/**
 * Keep the listings in step with the PR lists (`addForgeLists`): a saved or
 * removed connection forgets them, and "Check again" asks each one held again.
 * The keys are learnt from the resource as they are asked, since it names none.
 */
export function installIssueForgeLists(): Unsubscribe {
  const asked = new Map<string, IssueListKey>();
  const stopWatching = issueList.watch((key) => asked.set(listId(key), key));
  const stopLists = addForgeLists({
    held: (projectId) =>
      [...asked.values()]
        .filter((key) => key.projectId === projectId && issueList.get(key).status !== 'idle')
        .map((key) => heldList(issueList, key)),
    connectionChanged: (projectId) => {
      issueList.clear((key) => key.projectId === projectId);
      issueDetail.invalidate((item) => item.projectId === projectId);
    },
  });
  return () => {
    stopWatching();
    stopLists();
  };
}

interface IssueRowsState {
  /** Per task, the items whose rows show their text, by id. The view's only
   *  while it shows, so kept here: a view switch unmounts it. */
  expanded: Readonly<Record<string, readonly number[]>>;
}

export const useIssueRows = create<IssueRowsState>(() => ({ expanded: {} }));

const NONE: readonly number[] = [];

/** The ids of the task's expanded rows. */
export const expandedIssues = (s: IssueRowsState, taskId: string): readonly number[] =>
  s.expanded[taskId] ?? NONE;

/** Show or hide an item's text in the task's view. */
export function toggleIssue(taskId: string, id: number): void {
  useIssueRows.setState((s) => {
    const shown = expandedIssues(s, taskId);
    const next = shown.includes(id) ? shown.filter((i) => i !== id) : [...shown, id];
    return { expanded: { ...s.expanded, [taskId]: next } };
  });
}
