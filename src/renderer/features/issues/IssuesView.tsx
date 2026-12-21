import { useMemo, useRef, type ReactNode } from 'react';
import { CircleAlert, CircleDot, RefreshCw } from 'lucide-react';
import type { Task } from '@shared/types';
import { SEARCH_MIN_CHARS } from '@shared/search';
import { plural } from '@renderer/lib';
import { useResource, useSearch } from '@renderer/platform';
import { useListSearch } from '@renderer/state/keyboard';
import { useShallow } from 'zustand/react/shallow';
import { SearchField, SearchToggle, TopRow } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { useRovingList } from '@renderer/ui/hooks';
import { Button, EmptyState, Notice, Skeleton } from '@renderer/ui/primitives';
import { ConnectForgeAction, connectForgeWhy } from '@renderer/features/review/views';
import { addIssueToPrompt, linkIssue, referenceIssue } from './issueActions';
import { IssueCard } from './IssueCard';
import {
  ISSUE_WORDS,
  issueGroups,
  issueListing,
  type IssueKind,
  type IssueListing,
  type IssueRow,
  type IssueWords,
} from './issueRows';
import {
  addingIssues,
  expandedIssues,
  issueList,
  refreshIssues,
  toggleIssue,
  useIssueRows,
} from './issueStore';

const rowKey = (row: Pick<IssueRow, 'id'>) => String(row.id);

/**
 * The task sidebar's Issues view (Work items on Azure DevOps): the items
 * linked to the task, from the task itself so they show without the forge,
 * then the project's open ones, or with a search the forge's matches. A list
 * like any other: Space, Enter and a press show an item's text in its card.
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
  const many = words.view.toLowerCase();
  const { projectId } = task;
  const open = useResource(issueList, { projectId, query: '' });
  const found = useSearch(issueList, query, (q) => ({ projectId, query: q }));
  const searching = found.busy || found.data !== undefined || found.error !== undefined;
  const listing = searching
    ? issueListing(found.data, found.error === undefined ? null : { error: found.error })
    : issueListing(open.data, open.status === 'error' ? { error: open.error } : null);

  const listed = listing.kind === 'listed' ? listing.issues : null;
  const groups = useMemo(
    () => issueGroups(kind, task.linkedItems, listed ?? []),
    [kind, task.linkedItems, listed],
  );
  const rows = useMemo(() => [...groups.linked, ...groups.listed], [groups]);
  const expanded = useIssueRows(useShallow((s) => expandedIssues(s, task.id)));
  const adding = useIssueRows(useShallow((s) => addingIssues(s, task.id)));
  const nodes = useMemo(
    () => rows.map((row) => ({ key: rowKey(row), depth: 0, focusable: true, label: row.title })),
    [rows],
  );
  const toggleAt = (i: number) => toggleIssue(task.id, rows[i]!.id);
  const roving = useRovingList({ nodes, selectedIndex: -1, onShow: toggleAt, onOpen: toggleAt });

  const listRef = useRef<HTMLDivElement>(null);
  const keys = useListSearch({ query, onQuery, listRef });
  const typed = query.trim();
  const refresh = () =>
    refreshIssues({ projectId, query: typed.length >= SEARCH_MIN_CHARS ? typed : '' });

  const card = (row: IssueRow) => (
    <div key={rowKey(row)} role="listitem" className="contents">
      <IssueCard
        issue={row}
        projectId={projectId}
        words={words}
        row={roving.rowProps(rowKey(row))}
        expanded={expanded.includes(row.id)}
        adding={adding.includes(row.id)}
        onToggle={() => toggleIssue(task.id, row.id)}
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
        start={!searching && listed && plural(listed.length, `open ${words.one}`)}
        tools={
          <>
            <IconButton size="sm" title={`Refresh ${many}`} onClick={refresh}>
              <RefreshCw size={14} strokeWidth={1.8} />
            </IconButton>
            <SearchToggle title={`Search ${many}`} {...keys.toggle} />
          </>
        }
      />
      <SearchField
        {...keys.field}
        value={query}
        onChange={onQuery}
        placeholder={`Search ${many}`}
        busy={found.busy}
        count={searching && listed ? plural(groups.listed.length, words.one) : undefined}
      />
      <div ref={listRef} className="contents">
        <div
          ref={roving.listRef}
          onKeyDown={roving.onKeyDown}
          className="scrollbar-thin-hover flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pt-2 pb-2"
        >
          {headed && <Group title="Linked to this task">{groups.linked.map(card)}</Group>}
          <Group title={headed ? (searching ? 'Matches' : `Open ${many}`) : undefined}>
            <Listed
              listing={listing}
              projectId={projectId}
              words={words}
              searching={searching}
              onRetry={refresh}
            >
              {groups.listed.map(card)}
            </Listed>
          </Group>
        </div>
      </div>
    </div>
  );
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
  searching,
  onRetry,
  children,
}: {
  listing: IssueListing;
  projectId: string;
  words: IssueWords;
  searching: boolean;
  onRetry: () => void;
  children: ReactNode[];
}) {
  const many = words.view.toLowerCase();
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
          {searching ? `No ${many} match` : `No open ${many}`}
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
        <div key={i} className="grid gap-2 rounded-xl border border-line px-4 py-3.5">
          <Skeleton className={i % 2 ? 'h-4 w-3/4' : 'h-4 w-11/12'} />
          <Skeleton className="h-3.5 w-16" />
        </div>
      ))}
    </div>
  );
}
