import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import type { editor as monacoEditor } from 'monaco-editor';
import type { ITheme as XtermTheme } from '@xterm/xterm';
import { readOnlyView, type EditorView } from './types';
import type { LiveComment } from '@renderer/components/diffEditor/comments/types';
import type { DiffComment } from '@shared/types';
import { useCommentsStore } from '@renderer/stores/commentsStore';
import { useGit } from '@renderer/features/git/gitStore';
import { PrThreadOverlay } from '@renderer/components/diffEditor/prReview/PrThreadOverlay';
import type { ReviewNav } from '@renderer/components/diffEditor/prReview/useReviewNavigation';
import { PrFileActions } from '@renderer/components/diffEditor/prReview/PrFileActions';
import type { GroupIndex } from './tabs/editorLayout';
import { trayNotes } from '@renderer/components/review/outline';
import { usePrView } from '@renderer/components/diffEditor/prReview/usePrView';
import { draftSubmitLabel as prDraftSubmitLabel } from '@renderer/components/diffEditor/prReview/prViewPolicy';
import { useGutterSelection } from '@renderer/components/diffEditor/comments/useGutterSelection';
import { useFileComments } from '@renderer/components/diffEditor/comments/useFileComments';
import { commentScope, scopeLabel } from '@renderer/components/diffEditor/comments/commentScope';
import { useCommentShades } from '@renderer/components/diffEditor/comments/useCommentShades';
import { useCommentBands } from '@renderer/components/diffEditor/comments/useCommentBands';
import { useCommentDraft } from '@renderer/components/diffEditor/comments/useCommentDraft';
import { useCommentPrompt } from '@renderer/components/diffEditor/comments/useCommentPrompt';
import { useFileFade } from '@renderer/components/diffEditor/comments/useFileFade';
import { CommentOverlay } from '@renderer/components/diffEditor/comments/overlay/CommentOverlay';
import { CommentsMenu } from '@renderer/components/diffEditor/comments/CommentsMenu';
import { useGitBlame } from './blame/useGitBlame';
import { useFileLoad } from './editor/useFileLoad';
import { usePaneModels } from './editor/usePaneModels';
import { dirtyVersion, isDirty, subscribeDirty } from './models';
import type { Shown, TextRange } from './editorTabsStore';
import { useEditorSave } from './editor/useEditorSave';
import { useShownLines } from './editor/useShownLines';
import { absolutePath, isOutsideWorktree } from './editor/fileRef';
import { useTreeVersion } from '@renderer/features/files';
import { useMonacoEditor } from './editor/useMonacoEditor';
import { EditorHeader } from './editor/EditorHeader';
import { EditorViewport } from './editor/EditorViewport';
import { ReviewRail } from './editor/ReviewRail';
import { EditorContextMenu, type Compose } from './editor/EditorContextMenu';
import { PreviewFrame } from './editor/PreviewFrame';
import { previewKind } from './editor/previewDocument';
import './monaco-workers';
import { TextLink, Badge, Banner, Button, IconButton } from '@renderer/ui';
import { cn } from '@renderer/lib';

const WORDWRAP_KEY = 'diffEditor.wordWrap';
const BLAME_KEY = 'diffEditor.blame';
const SIDE_BY_SIDE_KEY = 'diffEditor.sideBySide';
const NO_COMMENTS: Record<string, DiffComment[]> = {};

interface EditorPaneProps {
  /** This pane's id, unique on the page: it holds the models it shows. */
  paneId: string;
  cwd: string;
  /** `cwd` is a task's worktree: git (blame) applies. */
  git: boolean;
  filePath: string;
  view: EditorView;
  activeTaskId: string | null;
  terminalTheme: XtermTheme;
  isDark: boolean;
  /** When set, the editor reveals the comment with this id once it lives in
   *  the current file's hydrated decorations, then calls onClearReveal. */
  revealCommentId: string | null;
  /** Jump to a comment, switching to its view (scope) + file as needed. */
  onNavigateToComment: (scope: string, filePath: string, commentId: string) => void;
  onClearReveal: () => void;
  /** The project `cwd` belongs to (PR review calls name it). */
  projectId: string | null;
  /** The editor group this pane shows. */
  group: GroupIndex;
  /** In a PR view: the groups' next/previous thread or draft (see
   *  `useReviewNavigation`), which this pane lends its editor and whose
   *  buttons sit in its toolbar. */
  reviewNav?: ReviewNav;
  /** Show this range once the file is on screen (go-to-definition, openFileAt). */
  revealRange: { range: TextRange; nonce: number } | null;
  onRevealed: (nonce: number) => void;
  /** `filePath` turned out to be a folder (a tab from before it was one). */
  onIsDirectory: (path: string) => void;
  /** Set while this is the file `dashctl show` put here last: it follows the
   *  file on disk, and each new show reads it again, opens it rendered or
   *  in its source, and points at its lines. */
  show: Shown | null;
}

export function EditorPane({
  paneId,
  cwd,
  git,
  filePath,
  view,
  activeTaskId,
  terminalTheme,
  isDark,
  revealCommentId,
  onNavigateToComment,
  onClearReveal,
  projectId,
  group,
  reviewNav,
  revealRange,
  onRevealed,
  onIsDirectory,
  show,
}: EditorPaneProps) {
  // The store holds the active task's comments: they belong here only while
  // this is that task's folder (activeTaskId is null otherwise).
  const commentsOn = useCommentsStore((s) => !s.disabled && s.taskId === activeTaskId);
  const storedByFile = useCommentsStore((s) => s.byFile);
  const commentsByFile = commentsOn ? storedByFile : NO_COMMENTS;
  const commentsDisabled = !commentsOn;
  const { state, reload } = useFileLoad(cwd, filePath, view);
  const isDirectory = state.kind === 'error' && state.code === 'IS_DIRECTORY';
  const onIsDirectoryRef = useRef(onIsDirectory);
  onIsDirectoryRef.current = onIsDirectory;
  useEffect(() => {
    if (isDirectory) onIsDirectoryRef.current(filePath);
  }, [isDirectory, filePath]);
  // The buffer's text, mirrored for the rendered preview.
  const [draft, setDraft] = useState<string>('');
  const [wordWrap, setWordWrap] = useState<boolean>(
    () => localStorage.getItem(WORDWRAP_KEY) === 'on',
  );
  // Inline git blame defaults ON; only an explicit 'off' disables it.
  const [blameEnabled, setBlameEnabled] = useState<boolean>(
    () => localStorage.getItem(BLAME_KEY) !== 'off',
  );
  const [sideBySide, setSideBySide] = useState<boolean>(
    () => localStorage.getItem(SIDE_BY_SIDE_KEY) === 'on',
  );
  const [previewing, setPreviewing] = useState(false);
  const kind = previewKind(filePath);
  const canPreview = kind !== null;

  // A file opens in its source; one shown rendered opens rendered (again
  // each time it is shown).
  const showNonce = show?.nonce ?? null;
  const showRendered = show?.rendered ?? false;
  useEffect(() => {
    setPreviewing(showRendered && kind !== null);
  }, [filePath, kind, showNonce, showRendered]);
  // Shown again: read it again. Shown, it follows the file as it changes on
  // disk (the folder watch the file tree uses).
  const lastShow = useRef(showNonce);
  useEffect(() => {
    const again = lastShow.current !== null && showNonce !== lastShow.current;
    if (showNonce !== null && again) reload();
    lastShow.current = showNonce;
  }, [showNonce, reload]);
  const absFile = absolutePath(cwd, filePath);
  const diskVersion = useTreeVersion(
    absFile.slice(0, absFile.lastIndexOf('/')),
    showNonce !== null,
  );
  useEffect(() => {
    if (diskVersion > 0) reload();
  }, [diskVersion, reload]);

  const blameLabelRef = useRef<HTMLDivElement | null>(null);
  const selectionDecorations = useRef<monacoEditor.IEditorDecorationsCollection | null>(null);
  const saveCmdRef = useRef<(() => void) | null>(null);
  // State (not ref) so the popover's `container` prop sees the actual node
  // after mount — refs alone don't trigger a re-render.
  const [editorAreaEl, setEditorAreaEl] = useState<HTMLDivElement | null>(null);
  // Lifted out of CommentOverlay so the band-rendering effect can also
  // intensify the rows owned by the hovered comment (bidirectional
  // hover-highlight).
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);

  // Commit views, and a PR's head that isn't the live file, are read-only.
  const isCommitView = readOnlyView(view);
  // A PR view shows the PR's review threads beside your notes and comments.
  const isPrView = view.kind === 'pr';
  // Comments anchor to the view's content state: 'live' (working/branch share
  // the working file) vs 'commit:<hash>'. The editor shows only this scope's
  // comments; the menu spans all scopes (grouped by view).
  const scope = commentScope(view);
  // Origin tag on bubbles whenever the open view isn't the plain working tree
  // (a PR view tags each one note or comment instead).
  const bubbleScopeLabel = view.kind === 'working' || isPrView ? undefined : scopeLabel(scope);
  // Comment count for the open commit — surfaced in the header's "Showing …" pill.
  const scopeCommentCount = useMemo(() => {
    let n = 0;
    for (const list of Object.values(commentsByFile))
      for (const c of list) if (c.viewScope === scope) n++;
    return n;
  }, [commentsByFile, scope]);

  const { editor, monaco, displayed, handleBeforeMount, handleMount, handleUnmount } =
    useMonacoEditor({
      isDark,
      terminalTheme,
      state,
      onSave: () => saveCmdRef.current?.(),
      onDraftChange: setDraft,
      isCommitView,
    });
  const modifiedEditor = editor?.getModifiedEditor() ?? null;

  // The widget's models: the working file's shared one in the live views.
  const forceReloadRef = useRef(false);
  const { attachedLoadId, working } = usePaneModels({
    holder: paneId,
    cwd,
    filePath,
    view,
    state,
    editor,
    forceRef: forceReloadRef,
  });

  // A plain file (outside the worktree, A10) compares with the disk: once
  // saved, what was written is the original, so the saved edits stop showing
  // as changes.
  const plain = isOutsideWorktree(filePath);
  const onSaved = useCallback(
    (content: string) => editor?.getOriginalEditor().getModel()?.setValue(content),
    [editor],
  );
  const saveApi = useEditorSave({
    cwd,
    filePath,
    model: working,
    reload: () => {
      forceReloadRef.current = true;
      reload();
    },
    onSaved: plain ? onSaved : undefined,
  });
  const {
    saving,
    savedPill,
    stale,
    setStale,
    saveError,
    setSaveError,
    save,
    overwrite,
    reloadFromDisk,
  } = saveApi;

  const { pendingRange, setPendingRange, dragging } = useGutterSelection(
    modifiedEditor,
    monaco,
    !commentsDisabled,
  );
  const editable = !isCommitView && working !== null;
  // Shared with every other view of the file: one buffer, one dirty flag.
  useSyncExternalStore(subscribeDirty, dirtyVersion);
  const dirty = editable && isDirty(working.uri.toString());
  // Unchanged files open as a plain editor: never split into two columns.
  const changed =
    displayed.kind === 'loaded' && displayed.originalContent !== displayed.modifiedContent;

  // A fresh load is on screen: mirror its buffer (which may hold edits made
  // in another group) and drop the previous file's transient state.
  useEffect(() => {
    if (attachedLoadId === 0) return;
    setDraft(editor?.getModifiedEditor().getValue() ?? '');
    setPendingRange(null);
    setStale(null);
    setSaveError(null);
  }, [attachedLoadId, editor, setPendingRange, setStale, setSaveError]);

  // Fade-on-file-change: bumps only after the new file's content has actually
  // loaded (not on the click), so the fade-in coincides with the visual swap.
  const fileFadeNonce = useFileFade(filePath, state.kind === 'loaded');

  // ── Comments binding ────────────────────────────────────
  // Owns Monaco decoration lifecycle for the current filePath. Hydration
  // and snapshot are both scoped via closure inside the hook, which kills
  // the previous file-ref-races (the source of the phantom-comment bug).
  // Loaded and on screen: decorations go on the models the widget shows.
  // (and of this file: the render that switches files still holds the last one's load).
  const isFileLoaded =
    state.kind === 'loaded' && attachedLoadId === state.loadId && state.filePath === filePath;
  // The PR view's review, threads and policy; inert in any other view.
  const pr = usePrView({
    view,
    scope,
    activeTaskId,
    projectId,
    cwd,
    filePath,
    isFileLoaded,
  });
  // A PR view's head: the version of the files its line drafts are written on.
  const prHead = view.kind === 'pr' ? view.head : null;
  const binding = useFileComments({
    enabled: commentsOn,
    filePath,
    isFileLoaded,
    editor,
    monaco,
    scope,
    newKind: pr.newKind,
    commit: prHead,
  });
  const liveComments = binding.liveComments;
  const shadeById = useCommentShades(liveComments);

  // Scroll to a live comment + select + focus. Shared by the cross-file
  // reveal effect and the same-file dropdown navigation. Returns true on a
  // successful jump so callers can clear handoff tokens conditionally.
  const revealLive = useCallback(
    (c: LiveComment): boolean => {
      if (!modifiedEditor || !monaco) return false;
      const model = modifiedEditor.getModel();
      if (!model) return false;
      const range = model.getDecorationRange(c.decorationId);
      if (!range) return false;
      modifiedEditor.revealRangeInCenter(range, monaco.editor.ScrollType.Smooth);
      modifiedEditor.setSelection(range);
      modifiedEditor.focus();
      return true;
    },
    [modifiedEditor, monaco],
  );

  // Cross-file navigation from CommentsMenu: when the user clicks a comment
  // that lives in a different file, the parent flips selectedPath + sets
  // revealCommentId. This effect waits for the target id to show up in the
  // current file's hydrated `comments`, then reveals and clears the token.
  useEffect(() => {
    if (!revealCommentId) return;
    const target = liveComments.find((c) => c.id === revealCommentId);
    if (!target) return;
    if (revealLive(target)) onClearReveal();
  }, [revealCommentId, liveComments, revealLive, onClearReveal]);

  // Lines `dashctl show` points at, once the file is on screen.
  useShownLines({
    editor: modifiedEditor,
    monaco,
    lines: show?.lines ?? null,
    nonce: showNonce,
    ready: isFileLoaded,
  });

  // A range asked for from outside (openFileAt): reveal it once on screen.
  useEffect(() => {
    if (!revealRange || !isFileLoaded || !modifiedEditor || !monaco) return;
    modifiedEditor.revealRangeInCenter(revealRange.range, monaco.editor.ScrollType.Smooth);
    modifiedEditor.setSelection(revealRange.range);
    modifiedEditor.focus();
    onRevealed(revealRange.nonce);
  }, [revealRange, isFileLoaded, modifiedEditor, monaco, onRevealed]);

  useEffect(() => {
    localStorage.setItem(WORDWRAP_KEY, wordWrap ? 'on' : 'off');
  }, [wordWrap]);

  useEffect(() => {
    localStorage.setItem(BLAME_KEY, blameEnabled ? 'on' : 'off');
  }, [blameEnabled]);

  useEffect(() => {
    localStorage.setItem(SIDE_BY_SIDE_KEY, sideBySide ? 'on' : 'off');
  }, [sideBySide]);

  // Bridge useEditorSave → useMonacoEditor's ⌘S binding. The hook fires
  // saveCmdRef.current() from the keybinding; we keep this ref pointed at
  // the latest save callback so it never goes stale on re-render.
  useEffect(() => {
    saveCmdRef.current = () => void save();
  });

  // Selection highlight
  useEffect(() => {
    if (!modifiedEditor || !monaco) return;
    if (!selectionDecorations.current) {
      selectionDecorations.current = modifiedEditor.createDecorationsCollection();
    }
    if (!pendingRange) {
      selectionDecorations.current.clear();
      return;
    }
    selectionDecorations.current.set([
      {
        range: new monaco.Range(pendingRange.start, 1, pendingRange.end, 1),
        options: {
          isWholeLine: true,
          className: 'monaco-select-line',
          // Tints the line-number gutter for the selected range so the user
          // gets feedback that's distinct from a text selection.
          marginClassName: 'monaco-select-line-margin',
        },
      },
    ]);
  }, [pendingRange, modifiedEditor, monaco]);

  // Shade-aware band rendering (per-row decoration collection for the open
  // file). Owns its own decorations ref inside the hook.
  useCommentBands({
    modifiedEditor,
    monaco,
    liveComments,
    shadeById,
    disabled: commentsDisabled,
    hoveredCommentId,
  });

  // Inline git blame: on hover, a same-commit block highlight in the editor body
  // plus a band + info card on the right overview-ruler strip. Toggled from the
  // header (and the card's ×) via `blameEnabled`.
  const { rulerMark, rulerVisible, rulerSlide, rulerHost, holdLabel, releaseLabel } = useGitBlame({
    cwd,
    filePath,
    view,
    modifiedEditor,
    monaco,
    enabled: git && blameEnabled,
    canBlame: isFileLoaded && state.kind === 'loaded' && !state.isBinary && !state.isLargeFile,
  });

  // Keep the blame card fully visible: clamp its top so it never spills past the
  // editor area's bottom (commits on the last lines of a file). Runs before paint
  // so the clamp is never seen unapplied.
  useLayoutEffect(() => {
    const el = blameLabelRef.current;
    if (!el || !rulerMark || !editorAreaEl) return;
    const maxTop = editorAreaEl.clientHeight - el.offsetHeight - 4;
    el.style.top = `${Math.max(4, Math.min(rulerMark.top, maxTop))}px`;
  }, [rulerMark, editorAreaEl]);

  // In-progress comment (fresh-create vs dbl-click-to-edit) state.
  const draftApi = useCommentDraft({ modifiedEditor, setPendingRange, binding });

  // When a fresh comment draft opens, scroll its anchor line into the centre so
  // there's room above for the bubble (which renders above the line). Without
  // this, a draft placed on the last line(s) of a file is clipped at the editor's
  // bottom with no way to scroll to it (scrollBeyondLastLine is off). Deferred a
  // frame so the bubble's view-zone exists and the reveal accounts for it.
  useEffect(() => {
    if (dragging || !pendingRange || draftApi.editingId || !modifiedEditor || !monaco) return;
    const raf = requestAnimationFrame(() => {
      modifiedEditor.revealLineInCenter(pendingRange.start, monaco.editor.ScrollType.Smooth);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingRange, dragging, draftApi.editingId, modifiedEditor, monaco]);

  // The task's notes still to send: the menu below the code shows with any.
  const unsentNotes = useMemo(() => trayNotes(commentsByFile).unsent.length, [commentsByFile]);

  // One comment to the agent, with its live range and code ("Send now").
  const sendComment = useCommentPrompt({
    activeTaskId,
    filePath,
    modifiedEditor,
    monaco,
    liveComments,
    language: state.kind === 'loaded' ? state.language : '',
    scope,
  });

  // The PR view's next/previous thread or draft.
  const attachReviewNav = reviewNav?.attach;
  useEffect(() => {
    if (!attachReviewNav || !modifiedEditor || !monaco) return;
    return attachReviewNav(group, modifiedEditor, monaco);
  }, [attachReviewNav, group, modifiedEditor, monaco]);

  const editingKind = draftApi.editingId
    ? liveComments.find((c) => c.id === draftApi.editingId)?.kind
    : undefined;
  const draftSubmitLabel = prDraftSubmitLabel(isPrView, pr.newKind, editingKind);

  // The context menu's Add comment / Add note here: the composer on those
  // lines, its kind preset (in a PR view the pick sticks, as the switch's does).
  const compose = useMemo<Compose | undefined>(
    () =>
      commentsDisabled
        ? undefined
        : {
            canComment: pr.setNewKind !== null && pr.draftScope !== null,
            onCompose: (lines, kind) => {
              pr.setNewKind?.(kind);
              setPendingRange(lines);
            },
          },
    [commentsDisabled, pr.setNewKind, pr.draftScope, setPendingRange],
  );

  const showCommentsMenu = !commentsDisabled && unsentNotes > 0 && !isPrView;
  const store = useCommentsStore.getState;

  return (
    <div className="h-full flex flex-col min-w-0 min-h-0">
      <EditorHeader
        git={git}
        filePath={filePath}
        view={view}
        wordWrap={wordWrap}
        onToggleWordWrap={() => setWordWrap((w) => !w)}
        sideBySide={sideBySide}
        onToggleSideBySide={() => setSideBySide((v) => !v)}
        canSideBySide={changed}
        blameEnabled={blameEnabled}
        onToggleBlame={() => setBlameEnabled((b) => !b)}
        canPreview={canPreview}
        previewing={previewing}
        onTogglePreview={setPreviewing}
        commentCount={scopeCommentCount}
        reviewActions={
          view.kind === 'pr' && activeTaskId && reviewNav ? (
            <PrFileActions pr={view} taskId={activeTaskId} filePath={filePath} nav={reviewNav} />
          ) : null
        }
      />

      {stale && (
        <Banner
          tone="warn"
          className="mx-2 mt-2 shrink-0"
          actions={[
            { label: 'Overwrite', onAction: () => void overwrite(), variant: 'destructive' },
            { label: 'Reload from disk', onAction: () => void reloadFromDisk() },
            { label: 'Cancel', onAction: () => setStale(null), variant: 'ghost' },
          ]}
        >
          This file changed on disk since you opened it.
        </Banner>
      )}

      {saveError && (
        <Banner
          tone="fail"
          className="mx-2 mt-2 shrink-0"
          actions={[
            { label: 'Retry', onAction: () => void save() },
            { label: 'Dismiss', onAction: () => setSaveError(null), variant: 'ghost' },
          ]}
        >
          Couldn’t save: {saveError}
        </Banner>
      )}

      <EditorContextMenu cwd={cwd} filePath={filePath} editor={editor} compose={compose}>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <EditorViewport
            displayed={displayed}
            currentState={state}
            editable={editable}
            wordWrap={wordWrap}
            sideBySide={sideBySide && changed}
            changed={changed}
            commentGutter={liveComments.length > 0}
            beforeMount={handleBeforeMount}
            onMount={handleMount}
            onUnmount={handleUnmount}
            areaRef={setEditorAreaEl}
            fileFadeNonce={fileFadeNonce}
          >
            {editable && (dirty || saving || savedPill) && (
              <Button
                variant="pill"
                onClick={() => void save()}
                disabled={!dirty || saving}
                className={cn('absolute right-4 bottom-16 z-10', savedPill && 'animate-save-flash')}
              >
                {saving ? 'Saving…' : 'Save'}
              </Button>
            )}
            {state.kind === 'loading' && displayed.kind === 'loaded' && (
              <Badge className="absolute top-2 right-2 z-10 shadow-xs">
                <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
                Loading
              </Badge>
            )}
            {rulerMark &&
              (() => {
                const lineRange =
                  rulerMark.lineStart === rulerMark.lineEnd
                    ? `L${rulerMark.lineStart}`
                    : `L${rulerMark.lineStart}–${rulerMark.lineEnd}`;
                const band = (
                  <div
                    className="monaco-blame-ruler-band"
                    data-visible={rulerVisible}
                    data-slide={rulerSlide}
                    style={{ top: rulerMark.top, height: rulerMark.height }}
                  />
                );
                return (
                  <>
                    {rulerHost ? createPortal(band, rulerHost) : band}
                    <div
                      ref={blameLabelRef}
                      className="monaco-blame-ruler-label"
                      data-visible={rulerVisible}
                      data-slide={rulerSlide}
                      style={{ top: rulerMark.top }}
                      onMouseEnter={holdLabel}
                      onMouseLeave={releaseLabel}
                    >
                      <IconButton
                        size="sm"
                        title="Hide git blame"
                        className="absolute top-1 right-1"
                        onClick={() => setBlameEnabled(false)}
                      >
                        <X size={14} strokeWidth={1.8} />
                      </IconButton>
                      <span className="blame-label-author">{rulerMark.label.author}</span>
                      <span className="blame-label-meta">
                        {!rulerMark.label.uncommitted && (
                          <>
                            <span className="blame-label-sha">
                              <TextLink
                                title="Open this commit in the graph"
                                onClick={() =>
                                  useGit
                                    .getState()
                                    .openCommitGraphAtCommit(rulerMark.label.shortSha)
                                }
                              >
                                {rulerMark.label.shortSha}
                              </TextLink>
                            </span>
                            {rulerMark.label.age && (
                              <span className="blame-label-age">{rulerMark.label.age} ago</span>
                            )}
                          </>
                        )}
                        <span className="blame-label-lines">{lineRange}</span>
                      </span>
                      {!rulerMark.label.uncommitted && rulerMark.label.summary && (
                        <span className="blame-label-summary">{rulerMark.label.summary}</span>
                      )}
                    </div>
                  </>
                );
              })()}
            {isPrView && pr.threadContext && (
              <PrThreadOverlay
                threads={pr.inlineThreads}
                context={pr.threadContext}
                modifiedEditor={modifiedEditor}
                area={editorAreaEl}
              />
            )}
            <ReviewRail
              diffEditor={editor}
              modifiedEditor={modifiedEditor}
              monaco={monaco}
              threads={pr.inlineThreads}
              comments={liveComments}
            />
            <CommentOverlay
              liveComments={liveComments}
              shadeById={shadeById}
              scopeLabel={bubbleScopeLabel}
              modifiedEditor={modifiedEditor}
              monaco={monaco}
              area={editorAreaEl}
              hoveredId={hoveredCommentId}
              onHoveredIdChange={setHoveredCommentId}
              onEditComment={draftApi.beginEdit}
              onDeleteComment={binding.remove}
              onReopenComment={(id) => store().markUnsent(id)}
              onPromoteComment={pr.canPromote ? (id) => store().setKind(id, 'comment') : undefined}
              onDemoteComment={(id) => store().setKind(id, 'note')}
              draftSubmitLabel={draftSubmitLabel}
              draftKind={{ value: pr.newKind, onChange: pr.setNewKind }}
              onSendNowDraft={
                activeTaskId
                  ? (text) => {
                      const id = draftApi.submit(text, dragging ? null : pendingRange);
                      if (id) sendComment(id);
                    }
                  : undefined
              }
              prHead={prHead}
              onAnchorComment={(id) => prHead && store().setCommit(id, prHead)}
              pendingRange={dragging ? null : pendingRange}
              pendingText={draftApi.pendingText}
              editingId={draftApi.editingId}
              onSubmitDraft={(text) => draftApi.submit(text, dragging ? null : pendingRange)}
              onCancelDraft={draftApi.cancel}
            />
          </EditorViewport>
          {/* Below the code, not over it. */}
          {showCommentsMenu && activeTaskId && (
            <div className="flex shrink-0 justify-end border-t border-edge/6 px-3 py-1">
              <CommentsMenu
                taskId={activeTaskId}
                unsent={unsentNotes}
                onNavigate={onNavigateToComment}
              />
            </div>
          )}
          {/* Rendered preview overlays the editor (kept mounted underneath so
            toggling back to Code preserves scroll, cursor, and comment state). */}
          {kind && previewing && (
            <div className="absolute inset-0 z-30">
              <PreviewFrame
                kind={kind}
                cwd={cwd}
                filePath={filePath}
                text={draft}
                isDark={isDark}
                background={terminalTheme.background}
              />
            </div>
          )}
        </div>
      </EditorContextMenu>
    </div>
  );
}
