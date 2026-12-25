import { caughtAs } from '@shared/caught';
import type { FileChange, UpstreamCommits } from '@shared/git';
import type { Task } from '@shared/types';
import { upstreamCommits, useGit, viewOfSection, type FilesScope } from '@renderer/features/git';
import type { SyncLinks } from '@renderer/features/git/views';
import {
  activePath,
  editorPaneId,
  showsPreview,
  useListFold,
  type EditorView,
} from '@renderer/features/editor';
import { closeEditorTabs, type EditorWorkspace } from '@renderer/features/editor/browser';
import type { OpenOptions } from '@renderer/features/files';
import { firstOpenThread } from '@renderer/features/review';
import { focus } from '@renderer/state/keyboard';
import type { RailShow } from './rail';
import { firstListedChange, firstTreeFile, pickView } from './sidebarState';
import type { SidebarView, TabView } from './sidebarViews';
import { taskSidebar, useTaskSidebar } from './taskSidebar';
import { useReviewMode } from './useReviewMode';

/** Unfold the expanded sidebar's list column from its rail. */
const unfoldList = () => useListFold.getState().setListFolded(false);

/**
 * Where the task sidebar goes: the view picked (a tab, the rail, Details), what
 * that does to its state (narrow, expanded, the list column folded), and the
 * editor opened on a file, a diff or a commit. Review mode runs inside it, as
 * it decides what its own views open.
 */
export function useSidebarNavigation({
  task,
  ws,
  expanded,
  scope,
  files,
  onOpenEditor,
  onNarrow,
  onViewDiff,
  onCloseEditor,
}: {
  task: Task;
  ws: EditorWorkspace;
  /** The editor shows beside the list, or holds there mid-motion. */
  expanded: boolean;
  scope: FilesScope;
  /** The working tree's changes, as Files lists them. */
  files: readonly FileChange[];
  /** Open the editor on its open tabs, expanding the sidebar, unless it shows. */
  onOpenEditor: () => void;
  /** Go narrow, keeping the editor out of sight. */
  onNarrow: () => void;
  onViewDiff: (filePath: string, staged: boolean) => void;
  /** The editor's last tab closed: close the editor. */
  onCloseEditor: () => void;
}) {
  // The view shown, the open task's (`taskSidebar`): a task in review mode
  // opens on Overview, and review mode moves it between renders.
  const sidebarView = useTaskSidebar((s) => s.view);
  const lastTab = useTaskSidebar((s) => s.lastTab);
  const { view: editorView, selectView } = ws;

  // The editor store decides, not `expanded`: going narrow, the split holds
  // expanded until the ease ends while the editor is already hidden, and a
  // hidden editor closes as the ease lands.
  const openEditor = onOpenEditor;
  // A row's Enter opens in the focused group (it never opens to the side),
  // which may mount only once the sidebar has expanded: `enter` waits for it.
  const enterEditor = (opts?: OpenOptions) => {
    if (opts?.focus) focus.enter(editorPaneId(ws.layout.focused));
  };
  const openFile = (path: string, opts?: OpenOptions) => {
    // A row's Space on the file its preview already shows hides it again.
    if (opts?.toggle && expanded && showsPreview(ws.layout, path)) {
      void closeEditorTabs(ws, ws.layout.focused, [path], onCloseEditor);
      return;
    }
    ws.openFile(path, opts);
    openEditor();
    enterEditor(opts);
  };

  const review = useReviewMode(task, ws, { openFile, openEditor });
  const reviewing = review.mode !== null;
  const commits = review.commits ? review.commits.commits : ws.data.commits;

  // Leaving History drops the commit it showed, so the editor doesn't keep a
  // view its list no longer shows: for the PR's view in review mode, the
  // working tree otherwise.
  const selectTab = (next: TabView) => {
    taskSidebar.show(next);
    review.onPickView(next);
    // PRs lists them again as it shows, as the forge may have moved on.
    if (next === 'prs') review.refreshPrs();
  };
  const viewDiff = (filePath: string, staged: boolean) => {
    taskSidebar.show('files');
    onViewDiff(filePath, staged);
  };
  // Files' change opens its diff: narrow, through the editor's target (which
  // expands); expanded, in the view of its section, as a preview like any
  // file's.
  const openChange = (path: string, staged: boolean, opened?: OpenOptions) => {
    const opts: OpenOptions = { ...opened, as: 'change' };
    // A row's Space shows a preview, as expanded: the target opens a kept tab.
    if (!expanded && !opts.toggle) {
      viewDiff(path, staged);
      enterEditor(opts);
      return;
    }
    const next = viewOfSection(staged ? 'staged' : 'unstaged');
    if (editorView.kind === 'working' && editorView.ref === next.ref) {
      openFile(path, opts);
      return;
    }
    // The other section's diff of the same file is not the one shown: Space
    // shows it rather than hiding it.
    selectView(next);
    openFile(path, { ...opts, toggle: false });
  };
  // Expanding on History opens the editor on the commit it picks. A row's
  // own click only picks it (unfolding its files): a file opens the editor.
  const showEditorView = (next: EditorView) => {
    selectView(next);
    openEditor();
  };
  // Expanding on a narrow view, as clicking its first row does: Files' first
  // change on its changes, else the last open file or the tree's first;
  // History's commit (the one picked, else the newest), the editor then
  // opening its first file. Review mode decides for its Overview, Files and
  // Comments.
  const expandOn = (on: TabView) => {
    if (review.expandOn(on)) return;
    if (on === 'files' && scope === 'changed') {
      const change = firstListedChange(files);
      if (change) viewDiff(change.path, change.staged);
      return;
    }
    if (on === 'history') {
      const hash = editorView.kind === 'commit' ? editorView.hash : commits[0]?.hash;
      if (hash) showEditorView({ kind: 'commit', hash });
      else openEditor();
      return;
    }
    if (on === 'files' && activePath(ws.layout)) {
      openEditor();
      return;
    }
    const path = firstTreeFile(ws.data.repoPaths);
    if (path) openFile(path, { preview: true });
    else openEditor();
  };
  // `reselect` goes narrow, never collapsed (that is the Hide control's, or
  // ⌘⌥B's); narrow, it expands on the view's first file.
  // Expanded with the tree folded away, picking another view unfolds it,
  // easing as the tree toggle does; leaving Details keeps the fold as it was.
  const pickTabView = (next: TabView, reselect: boolean) => {
    const pick = pickView({
      current: sidebarView,
      next,
      reselect,
      expanded,
      changesOnly: !reviewing && scope === 'changed',
      listedChanges: files.length,
      openThread: !!review.review && firstOpenThread(review.review.threads) !== null,
    });
    if (pick === 'none') return;
    if (pick === 'expand') {
      unfoldList();
      expandOn(next);
      return;
    }
    selectTab(next);
    if (pick === 'narrow') {
      onNarrow();
      return;
    }
    if (expanded) unfoldList();
  };
  // A view tab's own pick (a single click; `reselect`, the second of a
  // double); Details is the row's end, not a tab.
  const pickTab = (next: SidebarView, reselect = false) => {
    if (next !== 'details') pickTabView(next, reselect);
  };
  // A rail's click: Details, or the view tabs' own pick.
  const pickFromRail = (on: RailShow['view']) => {
    if (on === 'details') taskSidebar.showDetails();
    else if (on) {
      // Its tab may be hidden (ahead/behind leads to History all the same).
      taskSidebar.visit(on);
      pickTab(on);
    }
  };

  // Details' Last commit and the ahead count: History (its column unfolded),
  // on that commit, its files unfolded. The workspace keeps the pick while
  // the editor opens, and acts on it once the commit's files are in.
  const openCommit = (hash: string) => {
    taskSidebar.visit('history');
    unfoldList();
    showEditorView({ kind: 'commit', hash });
  };
  // A fresh read (`staleMs` 0): the counts may have moved since the last.
  const withUpstream = (show: (commits: UpstreamCommits) => void) => () => {
    void upstreamCommits
      .ensure(task.path)
      .then(show, caughtAs('sidebarNavigation.upstream', undefined));
  };

  return {
    review,
    /** History's commits: the PR's in review mode, else the branch's. */
    commits,
    openFile,
    openChange,
    selectTab,
    pickTab,
    /** The folded list column's rail: the pick, unfolding the column. */
    unfoldFromRail: (on: RailShow['view']) => {
      pickFromRail(on);
      unfoldList();
    },
    pickFromRail,
    toggleDetails: () => {
      if (sidebarView === 'details') selectTab(lastTab);
      else taskSidebar.showDetails();
    },
    /** The PR's commits, from review mode's Overview: History, unfolded. */
    showPrCommits: () => {
      selectTab('history');
      if (expanded) unfoldList();
    },
    openCommit,
    /** The ahead / behind counts: History on the newest unpushed commit (they
     *  are marked there), and the commit graph on the upstream's tip. */
    syncLinks: {
      onShowUnpushed: withUpstream(({ unpushed: [newest] }) => newest && openCommit(newest)),
      onShowUpstream: withUpstream(({ upstreamHead }) =>
        useGit.getState().openCommitGraph(task.projectId, upstreamHead ?? undefined),
      ),
    } satisfies SyncLinks,
  };
}
