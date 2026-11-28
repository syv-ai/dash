import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import type { ITheme as XtermTheme } from '@xterm/xterm';
import { readOnlyView, type EditorView } from './types';
import type { GroupIndex } from './tabs/editorLayout';
import type { EditorLayers } from './paneLayers';
import { useFileFade } from './editor/useFileFade';
import { useGitBlame } from './blame/useGitBlame';
import { useFileLoad } from './editor/useFileLoad';
import { usePaneModels } from './editor/usePaneModels';
import { dirtyVersion, isDirty, subscribeDirty } from './models';
import type { Shown } from './editorTabsStore';
import type { TextRange } from '@renderer/lib';
import { useEditorSave } from './editor/useEditorSave';
import { useShownLines } from './editor/useShownLines';
import { absolutePath, isOutsideWorktree, useTreeVersion } from '@renderer/features/files';
import { useMonacoEditor } from './editor/useMonacoEditor';
import { EditorHeader } from './editor/EditorHeader';
import { EditorViewport } from './editor/EditorViewport';
import { ReviewRail } from './editor/ReviewRail';
import { EditorContextMenu } from './editor/EditorContextMenu';
import { PreviewFrame } from './editor/PreviewFrame';
import { previewKind } from './editor/previewDocument';
import './monaco-workers';
import { TextLink, Badge, Banner, Button, IconButton } from '@renderer/ui';
import { cn } from '@renderer/lib';

const WORDWRAP_KEY = 'diffEditor.wordWrap';
const BLAME_KEY = 'diffEditor.blame';
const SIDE_BY_SIDE_KEY = 'diffEditor.sideBySide';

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
  /** What is drawn on the file besides its code (see `paneLayers`), and
   *  what the groups' layers answered, which the pane's are called with. */
  layers: EditorLayers;
  groupLayers: unknown;
  /** The file is in the workspace's folder; one outside it opens plain. */
  inWorktree: boolean;
  /** Show a commit blame names in the host's history; without it the sha is
   *  plain text. */
  onOpenCommit?: (shortSha: string) => void;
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
  layers,
  groupLayers,
  inWorktree,
  onOpenCommit,
  revealRange,
  onRevealed,
  onIsDirectory,
  show,
}: EditorPaneProps) {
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
  const saveCmdRef = useRef<(() => void) | null>(null);
  // State (not ref) so the popover's `container` prop sees the actual node
  // after mount — refs alone don't trigger a re-render.
  const [editorAreaEl, setEditorAreaEl] = useState<HTMLDivElement | null>(null);

  // Commit views, and a PR's head that isn't the live file, are read-only.
  const isCommitView = readOnlyView(view);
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
    setStale(null);
    setSaveError(null);
  }, [attachedLoadId, editor, setStale, setSaveError]);

  // Fade-on-file-change: bumps only after the new file's content has actually
  // loaded (not on the click), so the fade-in coincides with the visual swap.
  const fileFadeNonce = useFileFade(filePath, state.kind === 'loaded');

  // Loaded and on screen: decorations go on the models the widget shows.
  // (and of this file: the render that switches files still holds the last one's load).
  const isFileLoaded =
    state.kind === 'loaded' && attachedLoadId === state.loadId && state.filePath === filePath;
  // What the layers above the editor draw on this file: notes and comments,
  // and in a PR view its review threads.
  const { usePane } = layers;
  const layer = usePane(
    {
      group,
      cwd,
      filePath,
      view,
      activeTaskId,
      projectId,
      inWorktree,
      isFileLoaded,
      loadId: attachedLoadId,
      language: state.kind === 'loaded' ? state.language : '',
      diffEditor: editor,
      modifiedEditor,
      monaco,
      area: editorAreaEl,
      revealCommentId,
      onClearReveal,
      onNavigateToComment,
    },
    groupLayers,
  );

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
        commentCount={layer.commentCount}
        reviewActions={layer.headerActions}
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

      <EditorContextMenu cwd={cwd} filePath={filePath} editor={editor} compose={layer.compose}>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <EditorViewport
            displayed={displayed}
            currentState={state}
            editable={editable}
            wordWrap={wordWrap}
            sideBySide={sideBySide && changed}
            changed={changed}
            commentGutter={layer.gutter}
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
                              {onOpenCommit ? (
                                <TextLink
                                  title="Open this commit in the graph"
                                  onClick={() => onOpenCommit(rulerMark.label.shortSha)}
                                >
                                  {rulerMark.label.shortSha}
                                </TextLink>
                              ) : (
                                rulerMark.label.shortSha
                              )}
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
            <ReviewRail
              diffEditor={editor}
              modifiedEditor={modifiedEditor}
              monaco={monaco}
              marks={layer.marks}
            />
            {layer.overlays}
          </EditorViewport>
          {/* Below the code, not over it. */}
          {layer.footer && (
            <div className="flex shrink-0 justify-end border-t border-edge/6 px-3 py-1">
              {layer.footer}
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
