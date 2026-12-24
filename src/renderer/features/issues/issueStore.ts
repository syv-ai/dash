/**
 * What Dash has read of a project's issues or work items, each a resource.
 * Nothing polls: the Issues view lists them as it shows, as its search
 * settles and on its refresh; an item's text each time its row expands, and
 * a linked item the listing lacks as its card shows.
 *
 * | resource      | key             | from main    |
 * | `issueList`   | project, query  | `issue:list` |
 * | `issueDetail` | project, id     | `issue:get`  |
 */
import { create } from 'zustand';
import type { IssueDetail, IssueSummary } from '@shared/issues';
import type { ConnectionNeeded } from '@shared/pr';
import { connectionNeededFor } from '@shared/forgeConnection';
import { addForgeLists, heldList, standingOffer } from '@renderer/state/projects';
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

/** A listing: the items, in the forge's order, or the fix the person has to make
 *  first (a forge CLI to sign in, a token to reconnect), as the PR lists hold it. */
export type IssuesListed = IssueSummary[] | { unreachable: ConnectionNeeded };

/** Per project and query: its items (`IssuesListed`). */
export const issueList: Resource<IssueListKey, IssuesListed> = createResource({
  name: 'issueList',
  key: ({ projectId, query }) => `${projectId}\0${query}`,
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
  // Read again each time a row takes it up, the text last read staying meanwhile.
  staleMs: 0,
  fetch: (key) => request('issue:get', key),
});

/** An item's text, read now (or joining the read under way): a fetch superseded meanwhile (a refresh) is joined anew. */
export async function issueText(key: IssueKey): Promise<IssueDetail> {
  try {
    return await issueDetail.ensure(key);
  } catch (error) {
    if (isAbortError(error)) return issueText(key);
    throw error;
  }
}

/** List the project's items for `query` again, and read again the text of each
 *  item whose card takes it: unfolded, or not listed. */
export function refreshIssues(key: IssueListKey): void {
  void issueList.refresh(key);
  issueDetail.invalidate((item) => item.projectId === key.projectId);
}

/**
 * Keep the listings in step with the project's forge connection
 * (`addForgeLists`): a saved or removed connection forgets them, and "Check
 * again" asks again each one shown, or kept with the offer to connect.
 */
export const installIssueForgeLists = (): Unsubscribe =>
  addForgeLists({
    held: (projectId) =>
      issueList
        .keys(
          (key) =>
            key.projectId === projectId &&
            (issueList.subscribed(key) || standingOffer(issueList.get(key).data) !== null),
        )
        .map((key) => heldList(issueList, key)),
    connectionChanged: (projectId) => {
      issueList.clear((key) => key.projectId === projectId);
      issueDetail.invalidate((item) => item.projectId === projectId);
    },
  });

type IdsByTask = Readonly<Record<string, readonly number[]>>;

interface IssueRowsState {
  /** Per task, the items whose rows show their text, by id. The view's only
   *  while it shows, so kept here: a view switch unmounts it. */
  expanded: IdsByTask;
  /** Per task, the items whose text is on its way into its prompt, by id. */
  adding: IdsByTask;
}

export const useIssueRows = create<IssueRowsState>(() => ({ expanded: {}, adding: {} }));

const NONE: readonly number[] = [];

/** The ids of the task's expanded rows. */
export const expandedIssues = (s: IssueRowsState, taskId: string): readonly number[] =>
  s.expanded[taskId] ?? NONE;

/** The ids of the items whose text is on its way into the task's prompt. */
export const addingIssues = (s: IssueRowsState, taskId: string): readonly number[] =>
  s.adding[taskId] ?? NONE;

/** `ids` with `id` in it, or out of it. */
const withId = (ids: readonly number[], id: number, on: boolean): readonly number[] =>
  on ? [...ids.filter((i) => i !== id), id] : ids.filter((i) => i !== id);

/** Show or hide an item's text in the task's view, read again each time it shows. */
export function toggleIssue(task: { id: string; projectId: string }, id: number): void {
  const shown = expandedIssues(useIssueRows.getState(), task.id);
  const opens = !shown.includes(id);
  useIssueRows.setState((s) => ({
    expanded: { ...s.expanded, [task.id]: withId(shown, id, opens) },
  }));
  // The card of an item the listing lacks holds its text while folded too, so
  // opening it doesn't take the text up anew, which is what would read it again.
  if (opens) issueDetail.invalidate({ projectId: task.projectId, id });
}

/** Mark an item's text as on its way into the task's prompt, or there (or failed). */
export function markAdding(taskId: string, id: number, on: boolean): void {
  useIssueRows.setState((s) => ({
    adding: { ...s.adding, [taskId]: withId(addingIssues(s, taskId), id, on) },
  }));
}
