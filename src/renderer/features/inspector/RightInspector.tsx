import {
  Suspense,
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import type { ITheme as XtermTheme } from '@xterm/xterm';
import { useShallow } from 'zustand/react/shallow';
import { Info, X } from 'lucide-react';
import { hiddenTabs } from '@shared/sidebarTabs';
import { WorkingFiles, type RepoView, CommitBar, HistoryList } from '@renderer/features/git/views';
import {
  useCommitRun,
  useUnpushedCommits,
  useGit,
  useGitStatus,
  changedFileCount,
  defaultFilesScope,
  loadFilesScope,
  saveFilesScope,
  type FilesScope,
} from '@renderer/features/git';
import { ShellDrawerWrapper, expandShellDrawer } from '@renderer/features/terminal/views';
import { sessionRegistry } from '@renderer/features/terminal/browser';
import { PortsDrawerWrapper } from '@renderer/features/ports/views';
import { UsageSection } from '@renderer/features/usage/views';
import { TaskRail } from './TaskRail';
import { RAIL_PX, IconButton, MovableSlot, useMovable, HeldFrame } from '@renderer/ui/components';
import {
  ViewPanel,
  ViewTabs,
  type ViewTabsOption,
  folderSheet,
  folderStripSlot,
} from '@renderer/ui/blocks';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  handleHeld,
  panelEaseMs,
  type PanelImperativeHandle,
} from '@renderer/ui/primitives';
import type { RailShow } from './rail';
import { useTabLevels } from './tabLevels';
import { ViewRow } from './ViewRow';
import { viewRowMinPx } from './viewRowFit';
import type { SidebarMotion } from './sidebarMotion';
import { TaskDetails } from './TaskDetails';
import { AgentView } from '@renderer/features/agent/views';
import { IssuesView } from '@renderer/features/issues/views';
import { selectIssueKind } from '@renderer/features/issues';
import { cn } from '@renderer/lib';
import { clock, track, useSettledReport } from '@renderer/platform';
import { commentScope, useNotesOnScreen } from '@renderer/features/comments';
import { EditorGroups } from '@renderer/features/editor/views';
import { useEditorWorkspace } from '@renderer/features/editor/browser';
import {
  activePath,
  openFileAt,
  openTabAt,
  useListFold,
  useTreePanel,
} from '@renderer/features/editor';
import { normalViews, viewsAvailable } from './sidebarState';
import {
  REVIEW_VIEWS,
  isNormalView,
  isReviewView,
  viewOf,
  type NormalView,
  type SidebarView,
  type TabView,
} from './sidebarViews';
import { listOpening } from './inspectorWidths';
import { useListColumnWidth } from './useListColumnWidth';
import { useSidebarNavigation } from './useSidebarNavigation';
import { VIEW_FILES_SCOPE, viewHandlers } from './commands';
import { useViewKeys } from './useViewKeys';
import {
  PrStateIcon,
  PrsView,
  ReviewBanner,
  ReviewView,
  paneLayers,
} from '@renderer/features/review/views';
import {
  useReviewCheckout,
  taskPrList,
  useReviewTally,
  showReviewNotes,
} from '@renderer/features/review';
import { taskSidebar, useTaskSidebar } from './taskSidebar';
import { setShellDrawerAnimating, useShellDrawer } from './shellDrawer';
import { selectProjectHasGit, useProjects } from '@renderer/state/projects';
import type { EditorTarget } from '@renderer/features/editor';
import { useSettings } from '@renderer/state/settings';
import { focus, useChordKeys, useCommandHandlers, usePane } from '@renderer/state/keyboard';
import type { Task } from '@shared/types';

/** The motion goes between narrow and expanded: it holds the split. */
function holdsSplit(motion: SidebarMotion | null): boolean {
  return motion?.to === 'expanded' || motion?.to === 'narrow';
}

/** The editor's look mid-motion: shown before the ease going narrow and once
 *  it starts going expanded; fading only while it eases. */
function editorMotionClass(motion: SidebarMotion | null): string | false {
  if (!motion || !holdsSplit(motion)) return false;
  const easing = motion.phase === 'easing';
  const shown = motion.to === 'expanded' ? easing : !easing;
  return cn(
    // The panels' ease (App sets both while the sidebar moves).
    easing &&
      'transition-opacity duration-(--panel-ease) ease-(--panel-curve) motion-reduce:transition-none',
    !shown && 'opacity-0',
  );
}

interface RightInspectorProps {
  task: Task;
  /** What the editor opened on, or null while it isn't mounted (closed, or
   *  not yet: it mounts once the sidebar has eased to its expanded width). */
  diff: EditorTarget | null;
  /** The editor shows beside the list (expanded); otherwise the sidebar is
   *  narrow, an open editor kept mounted out of sight. */
  expanded: boolean;
  /** Mid-ease (see `SidebarMotion`): the expanded layout holds, going narrow
   *  included. */
  motion: SidebarMotion | null;
  /** The list column's share the layout planned (a motion's, or a landed
   *  expand's), till the column has taken it. */
  plannedListPct: number | null;
  /** The planned share is over: the column took it, or the person set another
   *  (`setPct`, of the split). */
  onPlannedListOver: (setPct?: number) => void;
  terminalTheme: XtermTheme;
  isDark: boolean;
  onViewDiff: (filePath: string, staged: boolean) => void;
  /** Open the editor on its open tabs, expanding the sidebar. */
  onOpenEditor: () => void;
  /** Go narrow, keeping the editor (tabs, unsaved edits) out of sight. */
  onNarrow: () => void;
  onCloseDiff: () => void;
  shellDrawerRef: RefObject<PanelImperativeHandle | null>;
  onTaskSettings: () => void;
  /** The view tabs' least width (px), as measured: the host keeps the sidebar
   *  that wide (`viewRowMinPx`), so the labels read in full. */
  onTabsMinWidth?: (px: number) => void;
  /** Collapsed (and not mid-motion): the rest stays mounted out of sight and
   *  out of reach of the keyboard. */
  railed: boolean;
  /** Show the sidebar narrow, from the rail; `terminal`: its drawer opened,
   *  the active terminal focused once the show is over. */
  onShow: (opts: { terminal: boolean }) => void;
}

/** The list column's narrowest in review mode, in px: its rows' counts and
 *  actions, and its header, fit at that. */
const REVIEW_LIST_MIN_PX = 320;

/**
 * The task sidebar: its usage, the view switch and the list over the task's
 * terminals, which stay mounted throughout so the shell is never re-attached;
 * expanded, the editor at its left, beside Claude's terminal, so the column
 * keeps its place at the window's edge.
 */
export function RightInspector({
  task,
  diff,
  expanded: expandedProp,
  motion,
  plannedListPct,
  onPlannedListOver,
  terminalTheme,
  isDark,
  onViewDiff,
  onOpenEditor,
  onNarrow,
  onCloseDiff,
  shellDrawerRef,
  onTaskSettings,
  onTabsMinWidth,
  railed,
  onShow,
}: RightInspectorProps) {
  const backKeys = useChordKeys('app.back');
  const viewChords = useViewKeys();
  const scopeKeys = useChordKeys(VIEW_FILES_SCOPE);
  const shellDrawerCollapsed = useSettings((s) => s.shellDrawerCollapsed);
  const setShellDrawerCollapsed = useSettings((s) => s.setShellDrawerCollapsed);
  const portsDrawerCollapsed = useSettings((s) => s.portsDrawerCollapsed);
  const setPortsDrawerCollapsed = useSettings((s) => s.setPortsDrawerCollapsed);
  const shellDrawerAnimating = useShellDrawer((s) => s.animating);
  const run = useCommitRun(task.path);
  // Blame's commit link in the editor: the commit, in the graph.
  const openCommitInGraph = useCallback(
    (shortSha: string) => useGit.getState().openCommitGraph(task.projectId, shortSha),
    [task.projectId],
  );

  // ── The editor's state: one workspace per task, open or not ──
  const editorMounted = diff !== null;
  // Going narrow, the expanded layout holds until the ease ends.
  const expanded = (expandedProp || holdsSplit(motion)) && editorMounted;
  useSettledReport(railed ? 'rail' : expandedProp ? 'expanded' : 'narrow', (mode) =>
    track('sidebar_mode_changed', { mode }),
  );
  // Files' scope: the user's pick for this task, else the changes when its
  // status first loads with any, else all files. Taken once, so the tree
  // doesn't swap under the user as changes come and go.
  // A plain folder (no git) has no changes: Files lists all its files.
  const hasGit = useProjects((s) => selectProjectHasGit(s, task.projectId));
  // The task's own status: none until it is in, never the last task's.
  const gitStatus = useGitStatus(hasGit ? task.path : null).data ?? null;
  const files = gitStatus?.files ?? [];
  const [pickedScope, setPickedScope] = useState(() => loadFilesScope(task.id));
  const [firstScope, setFirstScope] = useState<FilesScope | null>(null);
  if (firstScope === null && gitStatus) setFirstScope(defaultFilesScope(gitStatus.files.length));
  const scope: FilesScope = hasGit ? (pickedScope ?? firstScope ?? 'changed') : 'all';
  const pickScope = (next: FilesScope) => {
    setPickedScope(next);
    saveFilesScope(task.id, next);
  };
  // The diff's right side in review mode: the live file when the checkout is
  // at the PR's head and clean, else the head read-only, with a notice why.
  const checkout = useReviewCheckout(task);
  const sidebarView = useTaskSidebar((s) => s.view);
  const ws = useEditorWorkspace({
    tabsKey: task.id,
    cwd: task.path,
    projectId: task.projectId,
    editorOpen: editorMounted,
    // Agent lists the worktree's CLAUDE.md files, from the same listing.
    treeShown: sidebarView === 'files' || sidebarView === 'agent',
    historyShown: sidebarView === 'history',
    prLive: checkout.live,
  });
  const { view: editorView, selectView } = ws;
  // Details is the column's, like any view: the editor stays beside it.
  const split = expanded;
  // Mounted split with no motion (a task switch lands its layout at once, as
  // easing on every switch is too much movement): the editor fades in, this
  // once; the user's own moves fade it themselves.
  const [landedSplit, setLandedSplit] = useState(() => split && !motion && !railed);
  if (landedSplit && (!split || motion)) setLandedSplit(false);
  // Agent's pane: the session's scratchpad or the project's memory.
  const agentPane = useTaskSidebar((s) => s.agentPane);
  const search = useTaskSidebar((s) => s.search);
  const include = useTaskSidebar((s) => s.include);
  const nav = useSidebarNavigation({
    task,
    ws,
    expanded,
    scope,
    files,
    onOpenEditor,
    onNarrow,
    onViewDiff,
    onCloseEditor: onCloseDiff,
  });
  const { review, openFile, pickTab, syncLinks } = nav;
  const { mode } = review;
  const reviewing = mode !== null;
  // Review mode's tabs are its own, whatever they share a name with.
  const tabOnShow = railed || reviewing || !isNormalView(sidebarView) ? null : sidebarView;
  useSettledReport<NormalView | null>(
    tabOnShow,
    (tab) => {
      if (tab) track('sidebar_tab_shown', { tab });
    },
    { baseline: null },
  );
  const tally = useReviewTally(task.id, review.review);

  // The collapsed sidebar's rail: the pick, then show.
  const showFromRail = ({ view: on, terminal }: RailShow) => {
    nav.pickFromRail(on);
    onShow({ terminal });
  };
  // The folded list column's rail: the pick, unfolding the column beside
  // the editor; the terminal opens its drawer in it.
  const unfoldFromRail = ({ view: on, terminal }: RailShow) => {
    nav.unfoldFromRail(on);
    if (!terminal) return;
    const drawer = shellDrawerRef.current;
    if (drawer?.isCollapsed()) {
      setShellDrawerAnimating(true);
      expandShellDrawer(drawer);
    }
    requestAnimationFrame(() => sessionRegistry.focusActive(task.id, 'drawer'));
  };
  const unpushed = useUnpushedCommits(task.path);

  // Collapse/expand animates; the flag drops once the ease is over.
  const settleShellDrawer = (collapsed: boolean) => {
    setShellDrawerCollapsed(collapsed);
    if (!collapsed) track('terminal_drawer_opened');
    clock.after(panelEaseMs(), () => setShellDrawerAnimating(false));
  };

  // The commit actions, as Files' footer while it lists changes (review
  // mode's Files are the PR's).
  const commitBar = !reviewing &&
    sidebarView === 'files' &&
    scope === 'changed' &&
    files.length > 0 && <CommitBar cwd={task.path} run={run} />;

  const listPanelRef = useRef<PanelImperativeHandle>(null);
  const listColumn = useListColumnWidth({
    split,
    plannedPct: plannedListPct ?? undefined,
    mode: reviewing ? 'review' : 'normal',
    panelRef: listPanelRef,
    onPlannedWidthOver: onPlannedListOver,
  });

  // The view tabs' labels, measured: the list column (narrow, the sidebar)
  // never goes narrower than they and the row's chrome need.
  const [tabsMinPx, setTabsMinPx] = useState<number>();
  const listMinPx = tabsMinPx === undefined ? undefined : viewRowMinPx(tabsMinPx);
  // Review mode's header and rows need room for their counts and actions beside
  // their text (the tree and commits do with less), and the view tabs need
  // theirs in full.
  const listLeastPx = Math.max(listMinPx ?? 0, reviewing ? REVIEW_LIST_MIN_PX : 0);
  // Review mode's wider default needs more room.
  const listMostPct = reviewing ? 60 : 50;
  // Expanded, the list column folds to the collapsed sidebar's rail, never to
  // nothing, so a click on it always brings the column back.
  const {
    held: treeHeld,
    railed: treeRailed,
    onSettled: onTreeSettled,
    ...treePanel
  } = useTreePanel({
    panelRef: listPanelRef,
    collapsedSize: RAIL_PX,
    onFold: listColumn.onFold,
    pressed: listColumn.pressed,
    opening: (groupPx) =>
      listOpening({
        openPct: listColumn.openPct(),
        leastPx: listLeastPx,
        mostPct: listMostPct,
        groupPx,
      }),
  });
  const onTabsMeasured = (px: number) => {
    setTabsMinPx(px);
    onTabsMinWidth?.(px);
  };

  // PRs: normal mode's tab while the branch has PRs from or into it; once
  // the last goes, its view leaves for Files, as History's does once the
  // folder has no git (`sidebarModule`).
  const prCount = taskPrList(review.relevant).length;
  const available = useProjects(
    useShallow((s) => viewsAvailable(s, task.projectId, review.relevant)),
  );
  const hidden = hiddenTabs(useTabLevels(task));
  const visiting = useTaskSidebar((s) => s.visiting);
  const normalTabs = normalViews({ has: available, hidden, visiting });
  // Issues: normal mode's tab on a forge whose items a task links.
  const issueKind = useProjects((s) => selectIssueKind(s, task.projectId));
  const railPrs =
    reviewing || !normalTabs.includes('prs') ? null : { count: prCount, own: review.own };

  const counts: Partial<Record<TabView, { count?: number; countLabel: string }>> = {
    files: {
      count: (reviewing ? review.review?.files.length : changedFileCount(files)) || undefined,
      countLabel: 'Changed files',
    },
    threads: { count: tally?.threads || undefined, countLabel: 'Unresolved' },
    prs: { count: prCount, countLabel: 'Pull requests' },
  };

  // The views' tabs, in order (Details is the row's end button, not a tab).
  const viewTabs: ViewTabsOption<SidebarView>[] = (reviewing ? REVIEW_VIEWS : normalTabs).map(
    (id) => ({
      value: id,
      label: viewOf(id).label,
      shortcut: viewChords[id],
      ...counts[id],
    }),
  );

  // The view commands and review mode's, from wherever focus is: a view shows
  // and focus goes to its sheet once it has rendered (the view picked
  // replaces the one shown).
  const viewKeys = useCommandHandlers({
    ...review.handlers,
    ...viewHandlers({
      layout: railed ? 'collapsed' : expanded ? 'expanded' : 'narrow',
      tabs: viewTabs.map((t) => t.value),
      view: sidebarView,
      scope: hasGit && !reviewing ? scope : null,
      select: nav.selectTab,
      pickScope,
      toggleDetails: nav.toggleDetails,
      showNarrow: () => onShow({ terminal: false }),
      unfoldList: () => useListFold.getState().setListFolded(false),
      focusSheet: (details) => clock.after(0, () => focus.land(details ? 'details' : 'list')),
      showNotes: showReviewNotes,
    }),
  });

  const notesOffer = useNotesOnScreen({
    taskId: task.id,
    scope: commentScope(editorView),
    show: review.navigate,
  });

  // The commit actions are Files' footer (`CommitBar`), not the row's.
  const header = (
    <ViewRow
      tabsMinPx={tabsMinPx}
      tabs={
        <ViewTabs<SidebarView>
          variant="folder"
          aria-label="Task sidebar view"
          value={sidebarView}
          onChange={(v) => pickTab(v)}
          onReselect={(next) => pickTab(next, true)}
          onMinWidth={onTabsMeasured}
          options={viewTabs}
        />
      }
      end={
        <div className={folderStripSlot}>
          <IconButton
            size="sm"
            title={sidebarView === 'details' ? 'Hide details' : 'Details'}
            shortcut={sidebarView === 'details' ? undefined : viewChords.details}
            pressed={sidebarView === 'details'}
            onClick={nav.toggleDetails}
          >
            <Info size={14} strokeWidth={1.8} />
          </IconButton>
        </div>
      }
    />
  );

  const banner = mode && (
    <div className="shrink-0 px-1 pt-1 pb-3">
      <ReviewBanner mode={mode} state={review.review?.state ?? null} onExit={review.exit} />
    </div>
  );

  const usage = <UsageSection taskId={task.id} />;

  const history = (
    <HistoryList
      cwd={task.path}
      commits={nav.commits}
      loading={review.commits ? review.commits.loading : ws.data.commitsLoading}
      view={editorView}
      onSelectView={selectView}
      commentCountByScope={ws.commentCountByScope}
      pr={
        review.historyPr && {
          ...review.historyPr,
          icon: <PrStateIcon state={review.historyPr.state} />,
        }
      }
      commitFiles={editorView.kind === 'commit' ? ws.data.changedFiles : []}
      activePath={activePath(ws.layout)}
      onOpenFile={openFile}
      unpushed={reviewing ? undefined : unpushed}
      query={search.history}
      onQuery={(text) => taskSidebar.setSearch('history', text)}
      range={review.review ? { base: review.review.base, head: review.review.head } : undefined}
    />
  );

  const details = (
    <TaskDetails
      task={task}
      onEditSettings={onTaskSettings}
      onOpenCommit={nav.openCommit}
      syncLinks={syncLinks}
    />
  );

  const repo: RepoView = {
    git: ws.git,
    paths: ws.data.repoPaths,
    dirs: ws.data.repoDirs,
    ignored: ws.data.repoIgnored,
    changedFiles: ws.data.changedFiles,
    loading: ws.data.repoPathsLoading || ws.data.changedFilesLoading,
    badges: ws.badgeCounts,
    // A badge opens the file at its first note, in the editor.
    openComment: (path, commentId) => review.navigate(commentScope(editorView), path, commentId),
  };
  const filesView = (
    <WorkingFiles
      cwd={task.path}
      scope={scope}
      onScope={pickScope}
      scopeShortcut={scopeKeys}
      run={run}
      onOpenChange={nav.openChange}
      onOpenFile={openFile}
      activePath={activePath(ws.layout)}
      view={editorView}
      canOpenToSide={ws.layout.groups.length < 2}
      repo={repo}
      syncLinks={syncLinks}
      onOpenMatch={(path, range, opts) => openFileAt(path, range, opts)}
      query={search.files}
      onQuery={(text) => taskSidebar.setSearch('files', text)}
      include={include}
      onInclude={taskSidebar.setInclude}
    />
  );

  // Agent (normal mode's): the session's scratchpad and the project's
  // memory. Their files open here, in the task's editor, as Files' do:
  // a scratchpad or memory file by its absolute path, plain.
  const agentView = (
    <AgentView
      task={task}
      pane={agentPane}
      onPane={taskSidebar.setAgentPane}
      repoPaths={ws.data.repoPaths}
      activePath={activePath(ws.layout)}
      onOpenFile={(path) => openFile(path, { preview: true })}
      onOpenFileAt={(path, range, opts) => openTabAt(task, path, range, opts)}
      search={search}
      onSearch={taskSidebar.setSearch}
    />
  );

  // Review mode's column: the PR's header over the picked view; its Files
  // list every file at the PR's head (the editor's view) on "All files".
  const reviewColumn = mode && isReviewView(sidebarView) && (
    <ReviewView
      task={task}
      mode={mode}
      tab={sidebarView}
      repo={{
        paths: ws.data.repoPaths,
        dirs: ws.data.repoDirs,
        loading: ws.data.repoPathsLoading,
      }}
      history={history}
      tally={tally}
      activePath={activePath(ws.layout)}
      onOpenFile={review.openFile}
      canOpenToSide={ws.layout.groups.length < 2}
      onShowCommits={nav.showPrCommits}
      onShowTab={nav.selectTab}
      notice={checkout.notice}
      onNavigate={review.navigate}
      onExit={review.exit}
    />
  );

  // PRs (normal mode's): a drawer per PR from or into the branch.
  const prsView = (
    <PrsView
      task={task}
      relevant={review.relevant}
      onReview={review.enter}
      query={search.prs}
      onQuery={(text) => taskSidebar.setSearch('prs', text)}
    />
  );

  const issuesView = issueKind && (
    <IssuesView
      task={task}
      kind={issueKind}
      query={search.issues}
      onQuery={(text) => taskSidebar.setSearch('issues', text)}
    />
  );

  // Normal mode's views; Files stands in for Issues off a forge.
  const normalContent: Record<NormalView, ReactNode> = {
    files: filesView,
    history,
    agent: agentView,
    issues: issuesView || filesView,
    prs: prsView,
  };
  const tree = reviewColumn || (isNormalView(sidebarView) ? normalContent[sidebarView] : filesView);

  const list = sidebarView === 'details' ? details : tree;

  // The sheet is one pane, the list's or Details': the view decides which.
  // Collapsed to its rail, the sidebar has no pane to focus.
  const detailsShown = sidebarView === 'details';
  const sheetPane = usePane({
    id: detailsShown ? 'details' : 'list',
    kind: detailsShown ? 'details' : 'sidebarList',
    shown: !railed,
  });
  // The view tabs' sheet: the list under them, as an open file under its
  // tab, over Files' commit actions.
  const onSheet = (content: ReactNode) => (
    <div {...sheetPane} className={cn(sheetPane.className, 'flex h-full flex-col', folderSheet)}>
      <ViewPanel
        value={sidebarView}
        // Details last: it comes and goes as a view past the tabs' end.
        order={[...viewTabs.map((t) => t.value), 'details']}
        onChange={(v) => pickTab(v)}
        className="flex min-h-0 flex-1 flex-col"
      >
        {content}
      </ViewPanel>
      {commitBar}
    </div>
  );

  const withPorts = (content: ReactNode) => (
    <PortsDrawerWrapper
      taskId={task.id}
      collapsed={portsDrawerCollapsed}
      onCollapse={() => setPortsDrawerCollapsed(true)}
      onExpand={() => setPortsDrawerCollapsed(false)}
    >
      <div className="flex h-full min-h-0 flex-col">{content}</div>
    </PortsDrawerWrapper>
  );

  // The sidebar's column (usage, banner, view row, the sheet over the task's
  // terminals) moves between the one panel (narrow) and the split's list
  // panel (expanded) without remounting: a remount would re-attach the
  // shells, re-measure the column in a panel that has no width yet (headers
  // wrapping, usage dropping its rings), painting a jump before the motion,
  // and reset the tree's open folders and scroll. Split, `list` is the tree.
  const column = useMovable(
    <div className="flex h-full min-h-0 flex-col">
      {usage}
      {banner}
      {header}
      <div className="min-h-0 flex-1">
        <ShellDrawerWrapper
          taskId={task.id}
          cwd={task.path}
          collapsed={shellDrawerCollapsed}
          label={task.useWorktree ? 'Worktree' : 'Terminal'}
          terminalBg={terminalTheme.background}
          panelRef={shellDrawerRef}
          animating={shellDrawerAnimating}
          onAnimate={() => setShellDrawerAnimating(true)}
          onCollapse={() => settleShellDrawer(true)}
          onExpand={() => settleShellDrawer(false)}
        >
          {withPorts(onSheet(list))}
        </ShellDrawerWrapper>
      </div>
    </div>,
  );

  // The rail: the collapsed sidebar's, and the expanded one's list column
  // folded; `onShow` shows what it was clicked for.
  const rail = (onRailShow: (show: RailShow) => void) => (
    <TaskRail
      taskId={task.id}
      status={gitStatus}
      prs={railPrs}
      tabs={viewTabs.map((t) => t.value)}
      onShow={onRailShow}
    />
  );

  return (
    <>
      {railed && <div className="h-full bg-ground pt-2 pr-2 pb-2">{rail(showFromRail)}</div>}
      {/* pb-2: the terminal sheet keeps the same 8px gutter from the window's
          bottom edge as the main sheet. The sheets (list, editor, terminals)
          share the terminal palette's ground. */}
      <div
        ref={viewKeys}
        className={cn('flex h-full min-w-0 flex-col bg-ground pt-2 pr-2 pb-2', railed && 'hidden')}
        style={{ '--sheet-bg': terminalTheme.background } as CSSProperties}
      >
        {column.portal}
        <div ref={notesOffer} className="min-h-0 flex-1">
          <ResizablePanelGroup
            orientation="horizontal"
            defaultLayout={
              split ? { main: 100 - listColumn.width, list: listColumn.width } : undefined
            }
            onPointerDown={(e) => {
              if (handleHeld(e.currentTarget)) listColumn.press();
            }}
            onLayoutChanged={(layout, change) => {
              listColumn.onLayoutChanged(layout);
              onTreeSettled(change);
            }}
          >
            {/* The editor's panel, at the sidebar's left: beside Claude's
                terminal, so the list keeps its place at the window's edge as
                the editor opens and closes. Always mounted (narrow, it holds
                the column instead), so an open editor is never remounted. */}
            <ResizablePanel id="main" minSize="40%">
              {/* Mounted while open, out of sight while narrow: its tabs,
                  scroll and unsaved edits wait for the next file to open. */}
              {editorMounted && (
                <div
                  className={cn(
                    split ? 'h-full' : 'hidden',
                    editorMotionClass(motion),
                    landedSplit && 'motion-safe:animate-fade-in',
                  )}
                >
                  {/* The editor's place on the chrome; its groups draw their
                      own sheets, each joined to its active tab. */}
                  <div className="h-full overflow-hidden">
                    <Suspense fallback={null}>
                      <EditorGroups
                        ws={ws}
                        layers={paneLayers}
                        onOpenCommit={openCommitInGraph}
                        onNavigateToComment={review.navigate}
                        terminalTheme={terminalTheme}
                        isDark={isDark}
                        onEmpty={onCloseDiff}
                        actions={
                          <IconButton
                            size="sm"
                            title="Close editor"
                            shortcut={backKeys}
                            onClick={onCloseDiff}
                          >
                            <X size={14} strokeWidth={1.8} />
                          </IconButton>
                        }
                      />
                    </Suspense>
                  </div>
                </div>
              )}
              {!split && <MovableSlot host={column.host} />}
            </ResizablePanel>
            {/* Mounted only while split, after "main", which keeps its place
                in the tree either way. */}
            {split && (
              <>
                {/* A key on it makes the width that follows the user's, as a
                    press does (the group's `onPointerDown`). */}
                <ResizableHandle
                  onKeyDown={listColumn.gesture}
                  // Back to the mode's default, open, kept as the user's choice.
                  onDoubleClick={() => {
                    listColumn.reset();
                    // One with no room to open stays on its rail, its fold as it was.
                    if (listPanelRef.current?.isCollapsed() === false) {
                      useListFold.getState().setListFolded(false);
                    }
                  }}
                />
                <ResizablePanel
                  id="list"
                  // Where it splits (`listColumn.width`); the divider's double click
                  // goes back to the mode's default.
                  defaultSize={`${listColumn.width}%`}
                  minSize={listLeastPx || '15%'}
                  maxSize={`${listMostPct}%`}
                  {...treePanel}
                >
                  {/* Folded, the rail; the column (its terminals too) stays
                      mounted out of sight, held at its width against the
                      window's edge and faded as it folds and unfolds. */}
                  <HeldFrame held={treeHeld} railed={treeRailed} anchor="end">
                    {/* pl-2: the gutter between the editor and the column, inside
                        the list's panel, so the column is as wide as the
                        narrow sidebar's (`SIDEBAR_GUTTER_PX`). */}
                    {treeRailed && <div className="h-full pl-2">{rail(unfoldFromRail)}</div>}
                    <div
                      ref={listColumn.columnRef}
                      className={cn('h-full min-h-0 pl-2', treeRailed && 'hidden')}
                    >
                      <MovableSlot host={column.host} />
                    </div>
                  </HeldFrame>
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        </div>
      </div>
    </>
  );
}
