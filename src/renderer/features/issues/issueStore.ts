/**
 * What Dash has read of a project's issues or work items, each a resource.
 * Nothing polls: the Issues view lists them as it shows, as its search
 * settles and on its refresh; an item's text each time its row expands, and
 * a linked item the listing lacks as its card shows.
 *
 * | resource             | key                          | from main             |
 * | `issueList`          | project, filter, query, page | `issue:list`          |
 * | `issueDetail`        | project, id                  | `issue:get`           |
 * | `issueFilterOptions` | project                      | `issue:filterOptions` |
 */
import { create } from 'zustand';
import {
  issuePageCount,
  type IssueAsk,
  type IssueDetail,
  type IssueFilterOptions,
  type IssuePage,
} from '@shared/issues';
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

/** A page of a project's listing. */
export interface IssueListKey extends IssueAsk {
  projectId: string;
}

/** A listing whatever its page: what a turned page is a page of. */
type ListingOf = Omit<IssueListKey, 'page'>;

/** One of a project's items. */
export interface IssueKey {
  projectId: string;
  id: number;
}

/** A page of a listing: its items, in the forge's order, or the fix the person has to make
 *  first (a forge CLI to sign in, a token to reconnect), as the PR lists hold it. */
export type IssuesListed = IssuePage | { unreachable: ConnectionNeeded };

const listingId = ({ projectId, filter, query }: ListingOf): string =>
  [projectId, JSON.stringify(filter), query].join('\0');

/** Per listing, the ask made last for any of its pages. Answers can land out of
 *  order, so only this one's counts them: an older one tells of an older listing. */
const newestAsk = new Map<string, symbol>();

/** Per project, filter, query and page: its items (`IssuesListed`). */
export const issueList: Resource<IssueListKey, IssuesListed> = createResource({
  name: 'issueList',
  key: (key) => `${listingId(key)}\0${key.page}`,
  // Listed again each time the view starts showing it, the last listing staying meanwhile.
  staleMs: 0,
  fetch: async (key, signal) => {
    const listing = listingId(key);
    const ask = Symbol(listing);
    newestAsk.set(listing, ask);
    const reply = await ipc().invoke('issue:list', key);
    const newest = newestAsk.get(listing) === ask;
    if (newest) newestAsk.delete(listing);
    const unreachable = reply.success ? null : connectionNeededFor(reply.code);
    if (unreachable) return { unreachable };
    const page = unwrap(reply);
    // Here, not on a change of the page's data: an answer equal to the last
    // changes nothing there, yet can be news to a page turned to meanwhile.
    if (newest && !signal.aborted) countPages(key, issuePageCount(page.total));
    return page;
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

/** Per project: what its items can be filtered by. */
export const issueFilterOptions: Resource<string, IssueFilterOptions> = createResource({
  name: 'issueFilterOptions',
  key: (projectId) => projectId,
  fetch: (projectId) => request('issue:filterOptions', { projectId }),
});

/** Read the options again if some couldn't be: that answer counts as a success,
 *  so nothing else asks again before a refresh. */
export function recoverFilterOptions(projectId: string): void {
  if (issueFilterOptions.get(projectId).data?.labelsFailed)
    issueFilterOptions.invalidate(projectId);
}

/** An item's text, read now (or joining the read under way): a fetch superseded meanwhile (a refresh) is joined anew. */
export async function issueText(key: IssueKey): Promise<IssueDetail> {
  try {
    return await issueDetail.ensure(key);
  } catch (error) {
    if (isAbortError(error)) return issueText(key);
    throw error;
  }
}

/** List the page again, and read again what the filters offer and the text of
 *  each item whose card takes it: unfolded, or not listed. */
export function refreshIssues(key: IssueListKey): void {
  void issueList.refresh(key);
  issueFilterOptions.invalidate(key.projectId);
  issueDetail.invalidate((item) => item.projectId === key.projectId);
}

/**
 * Keep the listings in step with the project's forge connection
 * (`addForgeLists`): a saved or removed connection forgets them, and "Check
 * again" asks again each one shown, or kept with the offer to connect.
 */
export const installIssueForgeLists = (): Unsubscribe =>
  addForgeLists({
    held: (projectId) => [
      ...issueList
        .keys(
          (key) =>
            key.projectId === projectId &&
            (issueList.subscribed(key) || standingOffer(issueList.get(key).data) !== null),
        )
        .map((key) => heldList(issueList, key)),
      ...(issueFilterOptions.subscribed(projectId)
        ? [heldList(issueFilterOptions, projectId)]
        : []),
    ],
    connectionChanged: (projectId) => {
      issueList.clear((key) => key.projectId === projectId);
      issueFilterOptions.clear(projectId);
      issueDetail.invalidate((item) => item.projectId === projectId);
    },
  });

type IdsByTask = Readonly<Record<string, readonly number[]>>;

/** The page a task's view was turned to. */
interface TurnedPage {
  /** The listing it is a page of. */
  of: ListingOf;
  /** As asked for: it can lie past the listing's end since. */
  page: number;
  /** How many the listing has by the answer to the newest ask for any page of it, as each
   *  page's own answer is as old as its last read. */
  pages: number;
}

interface IssueRowsState {
  /** Per task, the items whose rows show their text, by id. The view's only
   *  while it shows, so kept here: a view switch unmounts it. */
  expanded: IdsByTask;
  /** Per task, the items whose text is on its way into its prompt, by id. */
  adding: IdsByTask;
  /** Per task, the page its view was last turned to. */
  turned: Readonly<Record<string, TurnedPage>>;
}

export const useIssueRows = create<IssueRowsState>(() => ({
  expanded: {},
  adding: {},
  turned: {},
}));

const NONE: readonly number[] = [];

/** The ids of the task's expanded rows. */
export const expandedIssues = (s: IssueRowsState, taskId: string): readonly number[] =>
  s.expanded[taskId] ?? NONE;

/** The ids of the items whose text is on its way into the task's prompt. */
export const addingIssues = (s: IssueRowsState, taskId: string): readonly number[] =>
  s.adding[taskId] ?? NONE;

/**
 * The page a view turned to `turned` shows of `listing`, and of how many: the
 * last there is where items closed since leave the page asked for past it.
 * Undefined where it was turned in another listing: it shows this one's first.
 */
export function turnedPage(
  turned: TurnedPage | undefined,
  listing: ListingOf,
): { page: number; pages: number } | undefined {
  if (!turned || listingId(turned.of) !== listingId(listing)) return undefined;
  return { page: Math.min(turned.page, turned.pages), pages: turned.pages };
}

/** Turn the task's view to `page` of a listing's `pages`. */
export function turnPage(taskId: string, of: ListingOf, page: number, pages: number): void {
  useIssueRows.setState((s) => ({ turned: { ...s.turned, [taskId]: { of, page, pages } } }));
}

/** Every view on the project's items starts on the first page again. */
export function forgetPages(projectId: string): void {
  useIssueRows.setState((s) => ({
    turned: Object.fromEntries(
      Object.entries(s.turned).filter(([, turned]) => turned.of.projectId !== projectId),
    ),
  }));
}

/** Keep `pages`, by an answer for one of its pages, for the views turned in the listing. */
function countPages(listing: ListingOf, pages: number): void {
  const { turned } = useIssueRows.getState();
  const recounted = Object.entries(turned).filter(
    ([, t]) => listingId(t.of) === listingId(listing) && t.pages !== pages,
  );
  if (recounted.length === 0) return;
  useIssueRows.setState({
    turned: {
      ...turned,
      ...Object.fromEntries(recounted.map(([taskId, t]) => [taskId, { ...t, pages }])),
    },
  });
}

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
