import React, { useState, useCallback, useMemo, useRef } from 'react';
import { GitCommitHorizontal, Loader2 } from 'lucide-react';
import { useMinuteClock, useResource } from '@renderer/platform';
import { Button, EmptyState } from '@renderer/ui/primitives';
import { reducedMotion } from '@renderer/lib';
import { useRovingList } from '@renderer/ui/hooks';
import { GraphSvg } from './GraphSvg';
import { CommitRow } from './CommitRow';
import { CommitDetailPanel } from './CommitDetail';
import { ROW_HEIGHT } from './graphLayout';
import { githubSlug as parseGithubSlug } from '@shared/urls';
import { commitDetail, commitGraph, loadMoreCommits } from '../resources';

import type { TaskBranchInfo } from './types';

interface CommitGraphViewProps {
  projectPath: string;
  gitRemote: string | null;
  taskBranches: Map<string, TaskBranchInfo>;
  onSelectTask: (taskId: string) => void;
  /** Select + scroll to the commit whose hash starts with this prefix, once,
   *  after the graph loads. Null/no-match leaves the graph at the top. */
  focusHash?: string | null;
}

/** Keyed by `projectPath` by its caller: a selection belongs to one project's graph. */
export function CommitGraphView({
  projectPath,
  gitRemote,
  taskBranches,
  onSelectTask,
  focusHash,
}: CommitGraphViewProps) {
  // Not `keepPrevious`: another project's rows are clickable, and their
  // detail would be read from this project's checkout.
  const graph = useResource(commitGraph, projectPath);
  const graphData = graph.data ?? null;
  // One clock for the list, not a timer per row.
  const now = useMinuteClock();
  const loading = graph.status === 'idle' || graph.status === 'loading';
  const [loadingMore, setLoadingMore] = useState(false);
  // The commit the user picked (null: closed); undefined until they pick, so
  // `focusHash` selects its commit once the graph has it, and no load after
  // steals a selection the user made.
  const [picked, setPicked] = useState<string | null>();
  const [detailClosing, setDetailClosing] = useState(false);

  const githubSlug = useMemo(() => parseGithubSlug(gitRemote), [gitRemote]);

  const focusRow = useMemo(
    () =>
      focusHash && graphData
        ? graphData.commits.findIndex((gc) => gc.commit.hash.startsWith(focusHash))
        : -1,
    [graphData, focusHash],
  );
  const focused = focusRow >= 0 ? graphData!.commits[focusRow]!.commit.hash : null;
  const selectedHash = picked !== undefined ? picked : focused;
  const selectedRow =
    selectedHash && graphData
      ? graphData.commits.findIndex((gc) => gc.commit.hash === selectedHash)
      : -1;
  // The rows' keys, every list's (`useRovingList`): Space and Enter pick a
  // commit as a click does, typing finds one by its subject.
  const nodes = useMemo(
    () =>
      (graphData?.commits ?? []).map((gc) => ({
        key: gc.commit.hash,
        depth: 0,
        focusable: true,
        label: gc.commit.subject,
      })),
    [graphData],
  );
  const roving = useRovingList({
    nodes,
    selectedIndex: selectedRow,
    onShow: (row) => handleSelectCommit(row),
    onOpen: (row) => handleSelectCommit(row),
  });

  // Keyed by the selection, never another commit's (`keepPrevious` off): a
  // slower reply for the row clicked before lands under its own key.
  const detail = useResource(
    commitDetail,
    selectedHash ? { cwd: projectPath, hash: selectedHash } : null,
  );

  // The list mounts once the graph has loaded: the focused commit scrolls to
  // the middle then, once per focused commit and only while the user has
  // picked none. A refetch that shifts its row leaves the user's scroll be.
  const scrolledTo = useRef<string | null>(null);
  const scrollToFocus = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !focused || picked !== undefined || scrolledTo.current === focused) return;
      scrolledTo.current = focused;
      el.scrollTo({
        top: Math.max(0, focusRow * ROW_HEIGHT - el.clientHeight / 2),
        behavior: 'smooth',
      });
    },
    [focused, focusRow, picked],
  );

  async function handleLoadMore() {
    if (!graphData || loadingMore) return;
    setLoadingMore(true);
    try {
      await loadMoreCommits(projectPath);
    } catch {
      // Superseded by a reload, or failed: the pages shown stay.
    } finally {
      setLoadingMore(false);
    }
  }

  // Badges match their graph lane. Before the early returns (Rules of Hooks).
  const refColors = useMemo(() => {
    const map = new Map<string, number>();
    if (!graphData) return map;
    for (const gc of graphData.commits) {
      for (const r of gc.commit.refs) {
        if (!map.has(r.name)) {
          map.set(r.name, gc.laneColor);
        }
      }
    }
    return map;
  }, [graphData]);

  function handleCloseDetail() {
    // Reduced motion: no fold runs, so no transitionend comes to wait for.
    if (reducedMotion()) handleDetailClosed();
    else setDetailClosing(true);
  }

  function handleDetailClosed() {
    setPicked(null);
    setDetailClosing(false);
  }

  function handleSelectCommit(row: number) {
    if (selectedRow === row) {
      handleCloseDetail();
      return;
    }
    setDetailClosing(false);
    setPicked(graphData!.commits[row]!.commit.hash);
  }

  if (loading) {
    return (
      <EmptyState
        className="h-full"
        icon={<Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />}
        title="Loading commit history..."
      />
    );
  }

  if (!graphData || graphData.commits.length === 0) {
    return (
      <EmptyState className="h-full" illustration={GitCommitHorizontal} title="No commits found" />
    );
  }

  const hasMore = graphData.commits.length < graphData.totalCount;

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Graph + commit list */}
      <div ref={scrollToFocus} className="scrollbar-thin-hover flex-1 overflow-y-auto min-w-0">
        <div className="flex">
          {/* SVG graph column */}
          <div className="shrink-0 sticky left-0 z-10 bg-well">
            <GraphSvg
              commits={graphData.commits}
              maxLanes={graphData.maxLanes}
              selectedRow={selectedRow >= 0 ? selectedRow : null}
            />
          </div>

          {/* Commit rows, as tall as the graph's (ROW_HEIGHT) */}
          <div
            className="flex-1 min-w-0"
            style={{ '--commit-row': `${ROW_HEIGHT}px` } as React.CSSProperties}
          >
            <div ref={roving.listRef} role="list" aria-label="Commits" onKeyDown={roving.onKeyDown}>
              {graphData.commits.map((gc, row) => {
                const key = gc.commit.hash;
                return (
                  <CommitRow
                    key={key}
                    graphCommit={gc}
                    selected={selectedRow === row}
                    taskBranches={taskBranches}
                    onSelectTask={onSelectTask}
                    refColors={refColors}
                    rowIndex={row}
                    githubSlug={githubSlug}
                    tabStop={key === roving.tabStop}
                    rowRef={roving.rowRef(key)}
                    onFocusRow={() => roving.focused(key)}
                    onClick={() => handleSelectCommit(row)}
                    now={now}
                  />
                );
              })}
            </div>

            {/* Load more */}
            {hasMore && (
              <div className="my-2 flex h-(--commit-row) items-center justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void handleLoadMore();
                  }}
                  disabled={loadingMore}
                >
                  {loadingMore
                    ? 'Loading...'
                    : `Load more (${graphData.totalCount - graphData.commits.length} remaining)`}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Detail panel */}
      {selectedRow >= 0 && (
        <CommitDetailPanel
          detail={detail.data ?? null}
          loading={detail.status === 'loading'}
          open={!detailClosing}
          cwd={projectPath}
          onClose={handleCloseDetail}
          onClosed={handleDetailClosed}
        />
      )}
    </div>
  );
}
