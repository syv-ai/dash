import { useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, CircleDot, ListFilter, RefreshCw } from 'lucide-react';
import { issuePageCount, type IssueFilter } from '@shared/issues';
import type { Task } from '@shared/types';
import { SEARCH_MIN_CHARS } from '@shared/search';
import { SEARCH_SETTLE_MS, useResource, useSearch, useSettled } from '@renderer/platform';
import { useListSearch } from '@renderer/state/keyboard';
import { useShallow } from 'zustand/react/shallow';
import { SearchField, SearchToggle, TopRow } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { useRovingList } from '@renderer/ui/hooks';
import { Button, Card, EmptyState, Notice, Skeleton } from '@renderer/ui/primitives';
import { ConnectForgeAction, connectForgeWhy } from '@renderer/features/review/views';
import { addIssueToPrompt, linkIssue, referenceIssue } from './issueActions';
import { IssueCard } from './IssueCard';
import { IssueFilterRow } from './IssueFilterRow';
import {
  clearIssueFilter,
  filterCount,
  filterFor,
  issueFilterOf,
  useIssueFilters,
} from './issueFilters';
import { IssuePager } from './IssuePager';
import {
  ISSUE_WORDS,
  issueGroups,
  issueListing,
  listedCount,
  matchedState,
  shownListing,
  type IssueKind,
  type IssueListing,
  type IssueRow,
  type IssueWords,
} from './issueRows';
import {
  addingIssues,
  expandedIssues,
  issueList,
  recoverFilterOptions,
  refreshIssues,
  toggleIssue,
  turnPage,
  turnedPage,
  useIssueRows,
} from './issueStore';

const rowKey = (row: Pick<IssueRow, 'id'>) => String(row.id);

/**
 * The task sidebar's Issues view, on GitHub and Azure DevOps alike: the items
 * linked to the task, from the task itself so they show without the forge,
 * then the project's that its filter lets through (the open ones, by default),
 * or with a search the forge's matches among them, a page at a time. The linked
 * group leads the first page alone, whatever the filter: on every page it would
 * repeat, and a search's matches are the forge's. A list like any
 * other: Space, Enter and a press show an item's text in its card.
 */
export function IssuesView({
  task,
  kind,
  query,
  onQuery,
}: {
  task: Pick<Task, 'id' | 'projectId' | 'linkedItems'>;
  kind: IssueKind;
  /** What the search box holds: from `SEARCH_MIN_CHARS`, the forge is asked for matches. */
  query: string;
  onQuery: (text: string) => void;
}) {
  const words = ISSUE_WORDS[kind];
  const { many } = words;
  const { projectId } = task;
  const typed = query.trim();
  const filter = filterFor(
    kind,
    useIssueFilters((s) => issueFilterOf(s, projectId)),
  );
  const filters = filterCount(filter);
  const [filtersShown, setFiltersShown] = useState(false);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const toggleFilters = () => {
    if (!filtersShown) recoverFilterOptions(projectId);
    setFiltersShown(!filtersShown);
  };
  const clearFilters = () => {
    clearIssueFilter(projectId);
    // The button pressed goes with the filters.
    filterToggle.current?.focus();
  };
  const turnedTo = useIssueRows((s) => s.turned[task.id]);
  const pageKey = (q: string) => {
    const listing = { projectId, filter, query: q };
    return { ...listing, page: turnedPage(turnedTo, listing)?.page ?? 1 };
  };
  const searching = typed.length >= SEARCH_MIN_CHARS;
  const asked = pageKey(searching ? typed : '');
  // Several presses in a row ask once, for what they end on, as typing does:
  // GitHub answers thirty searches a minute. Not across a change of the query:
  // `useSearch` waits that out, still on the page it has.
  const within = `${task.id}\0${asked.query}\0`;
  const pressed = `${within}${asked.page}\0${JSON.stringify(filter)}`;
  const settled = useSettled(pressed, SEARCH_SETTLE_MS);
  const waiting = settled !== pressed && settled.startsWith(within);
  const found = useSearch(issueList, query, (q) => (waiting ? null : pageKey(q)));
  const open = useResource(issueList, searching || waiting ? null : asked);
  const listing = waiting
    ? issueListing(issueList.get(asked).data, null)
    : shownListing(searching, open, found);

  const listed = listing.kind === 'listed' ? listing.page : null;
  const pages = turnedPage(turnedTo, asked)?.pages ?? (listed ? issuePageCount(listed.total) : 1);
  const lead = !searching && asked.page === 1;
  const groups = useMemo(
    () => issueGroups(kind, task.linkedItems, listed?.issues ?? null, lead),
    [kind, task.linkedItems, listed, lead],
  );
  const rows = useMemo(() => [...groups.linked, ...groups.listed], [groups]);
  const expanded = useIssueRows(useShallow((s) => expandedIssues(s, task.id)));
  const adding = useIssueRows(useShallow((s) => addingIssues(s, task.id)));
  const nodes = useMemo(
    () => rows.map((row) => ({ key: rowKey(row), depth: 0, focusable: true, label: row.title })),
    [rows],
  );
  const toggleAt = (i: number) => toggleIssue(task, rows[i]!.id);
  const roving = useRovingList({ nodes, selectedIndex: -1, onShow: toggleAt, onOpen: toggleAt });

  const listRef = useRef<HTMLDivElement>(null);
  const keys = useListSearch({ query, onQuery, listRef });
  const refresh = () => refreshIssues(asked);
  const turnTo = (page: number) => {
    turnPage(task.id, asked, page, pages);
    listRef.current?.firstElementChild?.scrollTo({ top: 0 });
  };

  const card = (row: IssueRow) => (
    <div key={rowKey(row)} role="listitem" className="contents">
      <IssueCard
        issue={row}
        projectId={projectId}
        words={words}
        row={roving.rowProps(rowKey(row))}
        expanded={expanded.includes(row.id)}
        adding={adding.includes(row.id)}
        onToggle={() => toggleIssue(task, row.id)}
        actions={{
          reference: () => void referenceIssue(task, row),
          addToPrompt: () => void addIssueToPrompt(task, row),
          link: row.linked ? undefined : () => void linkIssue(task, row),
        }}
      />
    </div>
  );
  const headed = groups.linked.length > 0;

  return (
    <div ref={keys.offerRef} className="flex h-full min-h-0 flex-col">
      <TopRow
        start={!searching && listed && listedCount(words, listed, filter.state)}
        tools={
          <>
            <IconButton size="sm" title={`Refresh ${many}`} onClick={refresh}>
              <RefreshCw size={14} strokeWidth={1.8} />
            </IconButton>
            <IconButton
              ref={filterToggle}
              size="sm"
              title={filters > 0 ? `Filter ${many}, ${filters} set` : `Filter ${many}`}
              pressed={filtersShown}
              count={filters}
              onClick={toggleFilters}
            >
              <ListFilter size={14} strokeWidth={1.8} />
            </IconButton>
            <SearchToggle title={`Search ${many}`} {...keys.toggle} />
          </>
        }
      />
      <IssueFilterRow
        projectId={projectId}
        kind={kind}
        filter={filter}
        open={filtersShown}
        onClear={clearFilters}
      />
      <SearchField
        {...keys.field}
        value={query}
        onChange={onQuery}
        placeholder={`Search ${many}`}
        busy={found.busy}
        count={
          searching && listed
            ? listedCount(words, listed, matchedState(kind, typed, filter.state))
            : undefined
        }
      />
      <div ref={listRef} className="contents">
        <div
          ref={roving.listRef}
          onKeyDown={roving.onKeyDown}
          className="scrollbar-thin-hover flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pt-2 pb-2"
        >
          {headed && <Group title="Linked to this task">{groups.linked.map(card)}</Group>}
          <Group
            title={headed ? (searching ? 'Matches' : GROUP_TITLES[filter.state](many)) : undefined}
          >
            <Listed
              listing={listing}
              projectId={projectId}
              words={words}
              none={noneListed(words, { filter, searching, linkedOnly: !!listed?.total })}
              onClearFilters={filters > 0 && !filtersShown ? clearFilters : undefined}
              onRetry={refresh}
            >
              {groups.listed.map(card)}
            </Listed>
          </Group>
        </div>
      </div>
      {pages > 1 && listing.kind !== 'connect' && (
        <IssuePager many={many} page={asked.page} pages={pages} onTurn={turnTo} />
      )}
    </div>
  );
}

/** The heading over the listed items where the linked ones go first. */
const GROUP_TITLES: Record<IssueFilter['state'], (many: string) => string> = {
  open: (many) => `Open ${many}`,
  closed: (many) => `Closed ${many}`,
  all: (many) => `All ${many}`,
};

/** What the list says where it has no items. `linkedOnly`: there are some, all in the linked group. */
function noneListed(
  { many }: IssueWords,
  {
    filter,
    searching,
    linkedOnly,
  }: { filter: IssueFilter; searching: boolean; linkedOnly: boolean },
): string {
  if (linkedOnly) return `No other ${many}`;
  if (filterCount(filter) > 0)
    return `No ${many} match ${searching ? 'the search and ' : ''}the filters`;
  return searching ? `No open ${many} match` : `No open ${many}`;
}

/** A group of the list, under its heading where it has one. */
function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      {title && <h2 className="type-subheading px-3 pt-1">{title}</h2>}
      <div role="list" className="flex flex-col gap-2">
        {children}
      </div>
    </section>
  );
}

/** The listed items (`children`), or what stands in for them: their loading,
 *  none, the offer to connect the forge, or why they couldn't be listed. */
function Listed({
  listing,
  projectId,
  words,
  none,
  onClearFilters,
  onRetry,
  children,
}: {
  listing: IssueListing;
  projectId: string;
  words: IssueWords;
  /** What it says where there are none. */
  none: string;
  /** Given while a filter may be why there are none, its row folded: that has its own. */
  onClearFilters?: () => void;
  onRetry: () => void;
  children: ReactNode[];
}) {
  const { many } = words;
  switch (listing.kind) {
    case 'loading':
      return <LoadingCards label={`Listing ${many}`} />;
    case 'connect':
      return (
        <EmptyState
          illustration={CircleDot}
          title={`No ${many} to list`}
          description={connectForgeWhy(listing.unreachable, many)}
          action={
            <ConnectForgeAction
              projectId={projectId}
              unreachable={listing.unreachable}
              listed={many}
            />
          }
        />
      );
    case 'failed':
      return (
        <EmptyState
          illustration={CircleAlert}
          title={`Could not list the ${many}`}
          description={listing.error}
          action={
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          }
        />
      );
  }
  return (
    <>
      {listing.error && (
        <Notice tone="fail" className="mx-2">
          Could not list them again ({listing.error}); these are as last listed.
        </Notice>
      )}
      {children.length > 0 ? (
        children
      ) : (
        <p className="type-caption px-3 py-2">
          {none}
          {onClearFilters && (
            <>
              {'. '}
              <Button variant="link" onClick={onClearFilters}>
                Clear filters
              </Button>
            </>
          )}
        </p>
      )}
    </>
  );
}

/** Cards the size of the list's, while it is first listed. */
function LoadingCards({ label }: { label: string }) {
  return (
    <div className="grid gap-2" role="status" aria-label={label}>
      {[0, 1, 2].map((i) => (
        <Card key={i} padding="none">
          <div className="grid gap-2 px-4 py-3.5">
            <Skeleton className={i % 2 ? 'h-4 w-3/4' : 'h-4 w-11/12'} />
            <Skeleton className="h-3.5 w-16" />
          </div>
        </Card>
      ))}
    </div>
  );
}
