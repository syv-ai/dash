import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, ChevronRight, History } from 'lucide-react';
import { age } from '@shared/time';
import type { FileChange } from '@shared/git';
import type { CommitSummary, EditorView } from '@renderer/features/editor';
import type { OpenOptions } from '@renderer/features/files';
import { commentScope } from '@renderer/features/comments';
import { problemOf, useMinuteClock, useSearch } from '@renderer/platform';
import { useListSearch } from '@renderer/state/keyboard';
import { Badge, EmptyState, HoverCard } from '@renderer/ui/primitives';
import { Highlight, LIST_ROW_PX, Markdown } from '@renderer/ui/components';
import {
  LineStats,
  lineStatsWidth,
  SearchField,
  SearchNote,
  SearchToggle,
  TopRow,
  Tree,
  TreeRow,
  type TreeRowContext,
} from '@renderer/ui/blocks';
import type { Reveal } from '@renderer/ui/hooks';
import { historyNode, historyRows, pickCommit, type HistoryRow } from './historyRows';
import { CommitHoverCard } from './CommitHoverCard';
import { cn, matchRanges, plural } from '@renderer/lib';
import { historySearchRows, matchReason, type MatchedCommit } from './historySearch';
import { commitSearch } from './resources';
import { CHANGES_MIN_CHARS } from '@shared/search';

/** The task's open PR in History. `threads` and `body` are null until its
 *  review is fetched. */
export interface PrEntry {
  number: number;
  title: string;
  /** Its state icon in its state's colour (review's `PrStateIcon`): History
   *  sits below review, so it is handed the icon drawn. */
  icon: ReactNode;
  body: string | null;
  threads: number | null;
  /** Its lines added and deleted; null where the forge doesn't say. */
  additions: number | null;
  deletions: number | null;
  /** Review it: enter review mode for it. */
  onOpen: () => void;
  /** The hover card opened: fetch the review if it isn't yet. */
  onPeek: () => void;
}

interface HistoryListProps {
  /** The checkout the commits are read from. */
  cwd: string;
  commits: CommitSummary[];
  loading: boolean;
  view: EditorView;
  /** A commit. The way back is Files, so it has no row here. */
  onSelectView: (view: EditorView) => void;
  /** Comments needing attention per scope ('commit:<hash>' is read here). */
  commentCountByScope: Map<string, number>;
  /** The task's open PR, as a row that enters review mode for it (none in
   *  review mode, whose History lists the PR's commits). */
  pr: PrEntry | null;
  /** The selected commit's files (listed under it), once loaded. */
  commitFiles: FileChange[];
  /** The file showing in the focused editor group. */
  activePath: string | null;
  /** A click opens a preview tab; a double-click keeps it. */
  onOpenFile: (path: string, opts?: OpenOptions) => void;
  /** Commits not on the upstream yet: marked with the "ahead" arrow. */
  unpushed?: ReadonlySet<string>;
  /** What the search box holds: while it holds text, the list keeps the commits that match. */
  query: string;
  onQuery: (text: string) => void;
  /** The commits listed are this range's (review mode's PR), which a search keeps to. */
  range?: { base: string; head: string };
}

/**
 * The task's history: its open PR, then its commits (in review mode the PR's
 * commits alone). The selected commit unfolds its files; picking one shows that commit's diff of
 * it in the editor.
 */
export function HistoryList({
  cwd,
  commits,
  loading,
  view,
  onSelectView,
  commentCountByScope,
  pr,
  commitFiles,
  activePath,
  onOpenFile,
  unpushed,
  query,
  onQuery,
  range,
}: HistoryListProps) {
  const activeHash = view.kind === 'commit' ? view.hash : null;
  // One clock for the list, not a timer per row.
  const now = useMinuteClock();
  // The selected commit unfolds its files; picking it again folds them away
  // (the view stays on the commit). Picking another commit unfolds that one.
  const [foldedHash, setFoldedHash] = useState<string | null>(null);
  // The PR's description is its hover card's: Space shows it and hides it
  // again, as Space on a PR does in the PRs view.
  const [prShown, setPrShown] = useState(false);
  const showPr = (open: boolean) => {
    if (open) pr?.onPeek();
    setPrShown(open);
  };
  const selectCommit = (hash: string) => {
    const pick = pickCommit(hash, activeHash, foldedHash);
    setFoldedHash(pick.foldedHash);
    if (pick.select) onSelectView({ kind: 'commit', hash });
  };

  // A search keeps the loaded commits that match at once, and adds what main
  // finds in the rest of the history once it answers.
  const listRef = useRef<HTMLDivElement>(null);
  const search = useListSearch({ query, onQuery, listRef });
  const searchShown = commits.length > 0;
  const searching = searchShown && query.trim() !== '';
  const typed = useDeferredValue(query);
  const found = useSearch(commitSearch, query, (q) =>
    searching ? { cwd, query: q, range, changes: false } : null,
  );
  // The diffs, slower, asked apart so the rest shows first.
  const inChanges = useSearch(commitSearch, query, (q) =>
    searching && q.length >= CHANGES_MIN_CHARS ? { cwd, query: q, range, changes: true } : null,
  );
  const matched = useMemo(
    () =>
      searching
        ? historySearchRows({ query: typed, commits, pr, found: [found, inChanges] })
        : null,
    [searching, typed, commits, pr, found, inChanges],
  );
  const listed: readonly (CommitSummary | MatchedCommit)[] = matched?.commits ?? commits;
  const rows = useMemo(
    () =>
      historyRows({
        pr: matched && !matched.pr ? null : pr,
        commits: listed,
        activeHash,
        foldedHash,
        files: commitFiles,
      }),
    [matched, pr, listed, activeHash, foldedHash, commitFiles],
  );
  // The selected commit is kept in sight when the view changes elsewhere.
  const reveal = useMemo<Reveal<HistoryRow> | null>(
    () => (activeHash ? { at: (r) => r.kind === 'commit' && r.commit.hash === activeHash } : null),
    [activeHash],
  );

  // The +/− cell fits the list's widest pair, the PR's included.
  const statsWidth = useMemo(() => lineStatsWidth(pr ? [pr, ...commits] : commits), [pr, commits]);

  return (
    <div ref={search.offerRef} className="@container flex h-full min-h-0 flex-col">
      {searchShown && <TopRow tools={<SearchToggle title="Search commits" {...search.toggle} />} />}
      {searchShown && (
        <SearchField
          {...search.field}
          value={query}
          onChange={onQuery}
          placeholder="Search commits"
          count={
            !matched
              ? undefined
              : inChanges.busy
                ? 'Searching changes…'
                : plural(matched.commits.length, 'commit')
          }
          busy={found.busy || inChanges.busy}
        />
      )}
      <div ref={listRef} className="contents">
        {rows.length > 0 && (
          <Tree
            aria-label="History"
            rows={rows}
            nodeOf={historyNode}
            reveal={reveal}
            className={cn('min-h-0', commits.length > 0 && 'flex-1')}
            isSelected={(row) =>
              row.kind === 'commit'
                ? row.selected
                : row.kind === 'file' && row.file.path === activePath
            }
            onToggle={(row) => row.kind === 'commit' && selectCommit(row.commit.hash)}
            // A file: Space previews it (and hides it again), Enter pins it and goes in.
            onShowRow={(row) => {
              if (row.kind === 'file') onOpenFile(row.file.path, { preview: true, toggle: true });
              else if (row.kind === 'pr') showPr(!prShown);
            }}
            onOpenRow={(row) => {
              if (row.kind === 'file') onOpenFile(row.file.path, { focus: true });
              else if (row.kind === 'pr') pr?.onOpen();
            }}
            estimateSize={() => LIST_ROW_PX.sm}
            renderRow={(row, ctx) => {
              if (row.kind === 'pr')
                return (
                  pr && (
                    <PrRow
                      pr={pr}
                      ctx={ctx}
                      statsWidth={statsWidth}
                      shown={prShown}
                      onShownChange={setPrShown}
                    />
                  )
                );
              if (row.kind === 'commit') {
                const c = row.commit;
                return (
                  <CommitRow
                    commit={c}
                    ctx={ctx}
                    cwd={cwd}
                    statsWidth={statsWidth}
                    unfolded={row.unfolded}
                    commentCount={
                      commentCountByScope.get(commentScope({ kind: 'commit', hash: c.hash })) ?? 0
                    }
                    unpushed={unpushed?.has(c.hash) ?? false}
                    onSelect={() => selectCommit(c.hash)}
                    now={now}
                    query={searching ? typed : ''}
                    reason={searching ? matchReason(c, typed) : null}
                  />
                );
              }
              const f = row.file;
              return (
                <TreeRow
                  ctx={ctx}
                  size="sm"
                  dimmed
                  tooltip={f.path}
                  trailing={
                    <span className="text-xs">
                      <LineStats add={f.additions} del={f.deletions} />
                    </span>
                  }
                  // A click previews it, ⌥ to the side; a double-click keeps it.
                  onActivate={(e) => onOpenFile(f.path, { toSide: e.altKey, preview: true })}
                  onDoubleClick={() => onOpenFile(f.path)}
                >
                  {f.path.slice(f.path.lastIndexOf('/') + 1)}
                </TreeRow>
              );
            }}
          />
        )}
        {searching && (
          <SearchNote
            failed={
              found.error !== undefined
                ? { what: 'commits', ...problemOf(found.error) }
                : inChanges.error !== undefined
                  ? { what: 'changes', ...problemOf(inChanges.error) }
                  : null
            }
            empty={rows.length === 0 && 'No commits match'}
          />
        )}
        {searching && inChanges.data?.stopped && (
          <p className="type-caption px-3 py-2">Search of changes stopped: too slow</p>
        )}
      </div>
      {loading && commits.length === 0 && <EmptyState title="Loading…" />}
      {!loading && commits.length === 0 && (
        <EmptyState icon={<History size={14} strokeWidth={1.8} />} title="No commits yet" />
      )}
    </div>
  );
}

/** A commit row's fixed columns, so they line up from row to row; the
 *  subject takes what is left and truncates first. The author shows only
 *  where the list is wide enough (its hover card names it anyway). The
 *  lines added and deleted share one more, sized to the list (`LineStats`). */
const COL = {
  sha: 'w-13 shrink-0',
  when: 'w-7 shrink-0',
  author: 'hidden w-18 shrink-0 truncate @md:block',
} as const;

/**
 * A commit as columns: short sha, age, author, lines added and deleted,
 * then its subject. Comments on it, the "not pushed" arrow and (selected) the fold
 * chevron trail it.
 */
function CommitRow({
  commit,
  ctx,
  cwd,
  statsWidth,
  unfolded,
  commentCount,
  unpushed,
  onSelect,
  now,
  query,
  reason,
}: {
  commit: CommitSummary;
  /** From `Tree`: the row's node, selection and focus wiring. */
  ctx: TreeRowContext;
  cwd: string;
  statsWidth: number;
  /** Its files are listed under it. */
  unfolded: boolean;
  commentCount: number;
  /** Not on the upstream yet. */
  unpushed: boolean;
  /** Select it, or (selected already) fold or unfold its files. */
  onSelect: () => void;
  /** The time its age is read against. */
  now: number;
  /** What a search matched: marked in its subject. */
  query: string;
  /** Why a search lists it, where its subject doesn't say ("in message"). */
  reason: string | null;
}) {
  const Chevron = unfolded ? ChevronDown : ChevronRight;
  const when = age(commit.authorDate * 1000, now);
  const { selected } = ctx;
  return (
    // The card's anchor wraps the row, which keeps its ref for the tree's focus.
    <CommitHoverCard commit={commit} cwd={cwd}>
      <div>
        <TreeRow
          ctx={ctx}
          size="sm"
          leading={
            <span className="flex items-center gap-2 text-xs text-ink-3 tabular-nums">
              <span className={COL.sha}>{commit.shortHash}</span>
              <span className={COL.when}>{when}</span>
              <span className={COL.author}>{commit.authorName}</span>
              <LineStats add={commit.additions} del={commit.deletions} width={statsWidth} />
            </span>
          }
          trailing={
            (commentCount > 0 || unpushed || selected || reason) && (
              <>
                {reason && <span className="type-caption">{reason}</span>}
                {commentCount > 0 && <Badge size="sm">{commentCount}</Badge>}
                {unpushed && (
                  <ArrowUp
                    size={14}
                    strokeWidth={1.8}
                    className="text-icon"
                    aria-label="Not pushed"
                  />
                )}
                {selected && (
                  <Chevron size={14} strokeWidth={1.8} className="text-icon" aria-hidden />
                )}
              </>
            )
          }
          onActivate={onSelect}
        >
          {commit.subject ? (
            <Highlight text={commit.subject} ranges={matchRanges(commit.subject, query)} />
          ) : (
            '(no subject)'
          )}
        </TreeRow>
      </div>
    </CommitHoverCard>
  );
}

/** The task's PR: review it (review mode), with a hover card holding its
 *  description. Its icon and number sit in the sha column, its lines in the
 *  commits' line cell. */
function PrRow({
  pr,
  ctx,
  statsWidth,
  shown,
  onShownChange,
}: {
  pr: PrEntry;
  ctx: TreeRowContext;
  statsWidth: number;
  /** Its hover card, the description, is open. */
  shown: boolean;
  onShownChange: (shown: boolean) => void;
}) {
  return (
    <HoverCard
      onOpen={pr.onPeek}
      open={shown}
      onOpenChange={onShownChange}
      content={
        <>
          <div className="type-heading wrap-break-word">
            #{pr.number} {pr.title}
          </div>
          {pr.body === null ? (
            <div className="type-caption">Loading…</div>
          ) : pr.body.trim() ? (
            <div className="type-body">
              <Markdown text={pr.body} />
            </div>
          ) : (
            <div className="type-caption">No description.</div>
          )}
        </>
      }
    >
      <div>
        <TreeRow
          ctx={ctx}
          size="sm"
          leading={
            <span className="flex items-center gap-2 text-xs text-ink-3 tabular-nums">
              <span className={cn(COL.sha, 'flex items-center gap-1')}>
                {pr.icon}
                <span>#{pr.number}</span>
              </span>
              <span className={COL.when} />
              <span className={COL.author} />
              <LineStats add={pr.additions ?? 0} del={pr.deletions ?? 0} width={statsWidth} />
            </span>
          }
          trailing={(pr.threads ?? 0) > 0 && <Badge size="sm">{pr.threads}</Badge>}
          onActivate={pr.onOpen}
        >
          {pr.title}
        </TreeRow>
      </div>
    </HoverCard>
  );
}
