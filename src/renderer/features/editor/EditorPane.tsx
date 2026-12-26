import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import type { ITheme as XtermTheme } from '@xterm/xterm';
import { shownRevision, type EditorView } from './types';
import type { GroupIndex, TabState } from './tabs/editorLayout';
import type { EditorLayers, PaneSurface } from './paneLayers';
import { useFileFade } from './editor/useFileFade';
import { useFileLoad, type LoadState } from './editor/useFileLoad';
import { dirtyVersion, isDirty, subscribeDirty } from './models';
import type { Shown } from './editorTabsStore';
import type { TextRange } from '@renderer/lib';
import { useEditorSave } from './editor/useEditorSave';
import { absolutePath, isOutsideWorktree, useTreeVersion } from '@renderer/features/files';
import { BlameCard } from './blame/BlameCard';
import { createPaneBinding, type PaneBinding } from './binding/paneBinding';
import { createPreviewCover } from './binding/extensions/focusTarget';
import { useSignal } from './binding/signal';
import { useEditorBinding } from './binding/useEditorBinding';
import { diffOptions } from './editor/diffOptions';
import { BLAME, SIDE_BY_SIDE, WORD_WRAP, useStoredFlag } from './editor/editorPrefs';
import { EditorHeader } from './editor/EditorHeader';
import { EditorViewport } from './editor/EditorViewport';
import { ReviewRail } from './editor/ReviewRail';
import { EditorContextMenu } from './editor/EditorContextMenu';
import { PreviewFrame } from './editor/PreviewFrame';
import { offerScripts } from './editor/htmlScripts';
import { useFilePreview } from './editor/useFilePreview';
import './monaco-workers';
import { Badge, Button, FailMark } from '@renderer/ui/primitives';
import { Banner } from '@renderer/ui/blocks';
import { dirname } from '@shared/paths';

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
  onNavigateToComment: (scope: string, filePath: string, commentId: string) => void;
  onClearReveal: () => void;
  /** The project `cwd` belongs to (PR review calls name it). */
  projectId: string | null;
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
  /** A group's file turned out to be a folder (a tab from before it was
   *  one). The same function for the pane's life. */
  onIsDirectory: (group: GroupIndex, path: string) => void;
  /** Set while this is the file `dashctl show` put here last: it follows the
   *  file on disk, and each new show reads it again and points at its lines. */
  show: Shown | null;
  /** The tab's own state, if it has any. */
  tab: TabState | null;
  /** The person showed the tab rendered, or its source. The same function for the pane's life. */
  onRendered: (group: GroupIndex, path: string, rendered: boolean) => void;
}

const LOADING: LoadState = { kind: 'loading' };

/**
 * The last load that settled, kept while the next file loads so the editor
 * stays mounted (no flash). Only 'loading' is held over: an empty selection
 * must unmount the previous file, not keep showing it.
 */
function useLastSettled(state: LoadState): LoadState {
  const [settled, setSettled] = useState(LOADING);
  if (state.kind !== 'loading' && settled !== state) setSettled(state);
  return state.kind !== 'loading' ? state : settled;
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
  tab,
  onRendered,
}: EditorPaneProps) {
  const isDirectory = useCallback(
    (path: string) => onIsDirectory(group, path),
    [onIsDirectory, group],
  );
  const { state, reload } = useFileLoad(cwd, filePath, view, isDirectory);
  const displayed = useLastSettled(state);
  const [wordWrap, setWordWrap] = useStoredFlag(WORD_WRAP);
  const [blameEnabled, setBlameEnabled] = useStoredFlag(BLAME);
  const [sideBySide, setSideBySide] = useStoredFlag(SIDE_BY_SIDE);
  const { kind, previewing, setPreviewing } = useFilePreview({
    filePath,
    view,
    tab,
    onRendered: (on) => onRendered(group, filePath, on),
  });
  const [cover] = useState(createPreviewCover);

  // Shown again: read it again. Shown, it follows the file as it changes on
  // disk (the folder watch the file tree uses).
  const showNonce = show?.nonce ?? null;
  const absFile = absolutePath(cwd, filePath);
  const diskVersion = useTreeVersion(dirname(absFile), showNonce !== null);
  const [read, setRead] = useState({ showNonce, diskVersion });
  if (read.showNonce !== showNonce || read.diskVersion !== diskVersion) {
    setRead({ showNonce, diskVersion });
    const shownAgain =
      read.showNonce !== null && showNonce !== null && showNonce !== read.showNonce;
    if (shownAgain || diskVersion !== read.diskVersion) reload();
  }

  // State, not a ref, so the popover's `container` re-renders with the node; a
  // ref alone doesn't re-render.
  const [editorAreaEl, setEditorAreaEl] = useState<HTMLDivElement | null>(null);

  // What the pane, and the layers above the editor, do on its Monaco widget,
  // outside React (`binding/`).
  const [bound] = useState(layers.bindPane);
  const [binding] = useState(() => createPaneBinding(bound.extensions));
  const editor = useSignal(binding.controller.editor);
  // The widget's models: the working file's shared one in the live views.
  const attached = useSignal(binding.models.attached);
  const { attachedLoadId, working } = attached;

  // Commit views, and a PR's head that isn't the live file, are read-only.
  const revision = shownRevision(view);
  const isCommitView = revision !== null;
  const version = useMemo(() => ({ file: absFile, revision }), [absFile, revision]);
  const isAttached = attached.file === absFile && attached.revision === revision;

  // A plain file (outside the worktree) compares with the disk: once
  // saved, what was written is the original, so the saved edits stop showing
  // as changes.
  const plain = isOutsideWorktree(filePath);
  const onSaved = useCallback(
    (content: string) => editor?.original.getModel()?.setValue(content),
    [editor],
  );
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
  } = useEditorSave({
    cwd,
    filePath,
    model: working,
    loadId: attachedLoadId,
    reload: () => {
      binding.models.forceNext();
      reload();
    },
    onSaved: plain ? onSaved : undefined,
  });

  const editable = !isCommitView && working !== null;
  useSyncExternalStore(subscribeDirty, dirtyVersion);
  const dirty = editable && isDirty(working.uri.toString());
  // Unchanged files open as a plain editor: never split into two columns.
  const changed =
    displayed.kind === 'loaded' && displayed.originalContent !== displayed.modifiedContent;

  // Once the new file's content has landed (not on the click), so the fade-in
  // coincides with the swap.
  const fadeLoadId = useFileFade(state);

  // Loaded and on screen: decorations go on the models the widget shows.
  // (and of this file: the render that switches files still holds the last one's load).
  const isFileLoaded =
    state.kind === 'loaded' && attachedLoadId === state.loadId && state.filePath === filePath;
  // What the layers above the editor draw on this file: notes and comments,
  // and in a PR view its review threads.
  const { usePane } = layers;
  const surface: PaneSurface = {
    group,
    cwd,
    filePath,
    view,
    activeTaskId,
    projectId,
    inWorktree,
    isFileLoaded,
    previewing,
    loadId: attachedLoadId,
    language: state.kind === 'loaded' ? state.language : '',
    editor,
    area: editorAreaEl,
    revealCommentId,
    onClearReveal,
    onNavigateToComment,
  };
  const layer = usePane(surface, groupLayers, bound);

  const splits = sideBySide && changed;
  const options = useMemo(
    () =>
      diffOptions({
        editable,
        wordWrap,
        sideBySide: splits,
        changed,
        commentGutter: layer.gutter,
      }),
    [editable, wordWrap, splits, changed, layer.gutter],
  );
  const theme = useMemo(() => ({ isDark, terminalTheme }), [isDark, terminalTheme]);
  const bind = useEditorBinding(binding.controller, {
    holder: paneId,
    cwd,
    filePath,
    view,
    state,
    options,
    isDark,
    terminalTheme,
    onSave: () => void save(),
    // Lines `dashctl show` points at, once the file is on screen.
    shown: show?.lines ? { lines: show.lines, nonce: show.nonce } : null,
    ready: isFileLoaded,
    reveal: revealRange,
    onRevealed,
    blame: git && blameEnabled,
    blameable: isFileLoaded && state.kind === 'loaded' && !state.isBinary && !state.isLargeFile,
    layer: { pane: surface, groups: groupLayers },
    cover,
  });

  return (
    <div className="h-full flex flex-col min-w-0 min-h-0">
      <EditorHeader
        git={git}
        filePath={filePath}
        view={view}
        wordWrap={wordWrap}
        onToggleWordWrap={() => setWordWrap(!wordWrap)}
        sideBySide={sideBySide}
        onToggleSideBySide={() => setSideBySide(!sideBySide)}
        canSideBySide={changed}
        blameEnabled={blameEnabled}
        onToggleBlame={() => setBlameEnabled(!blameEnabled)}
        canPreview={kind !== null}
        previewing={previewing}
        onTogglePreview={(on) => {
          setPreviewing(on);
          // Here, not as the file shows: a dialog that opened as an agent showed the file, or gave
          // it a script, would take the keys of whoever is typing.
          if (on && kind === 'html' && isAttached) offerScripts(version, binding.buffer.text.get());
        }}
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
          icon={<FailMark />}
          className="mx-2 mt-2 shrink-0"
          actions={[
            { label: 'Retry', onAction: () => void save() },
            { label: 'Dismiss', onAction: () => setSaveError(null), variant: 'ghost' },
          ]}
        >
          Couldn’t save: {saveError}
        </Banner>
      )}

      <EditorContextMenu
        cwd={cwd}
        filePath={filePath}
        editor={editor}
        click={binding.contextClick}
        compose={layer.compose}
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Out of the keyboard's reach while the preview covers it: typing would edit unseen. */}
          <div inert={previewing} className="contents">
            <EditorViewport
              displayed={displayed}
              currentState={state}
              options={options}
              theme={theme}
              onMount={bind}
              areaRef={setEditorAreaEl}
              fadeLoadId={fadeLoadId}
            >
              {editable && (dirty || saving || savedPill) && (
                <Button
                  variant="pill"
                  onClick={() => void save()}
                  disabled={!dirty || saving}
                  data-flash={savedPill || undefined}
                  className="absolute right-4 bottom-16 z-10"
                >
                  {saving ? 'Saving…' : 'Save'}
                </Button>
              )}
              {state.kind === 'loading' && displayed.kind === 'loaded' && (
                <Badge className="absolute top-2 right-2 z-10">
                  <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
                  Loading
                </Badge>
              )}
              <BlameCard
                blame={binding.blame}
                area={editorAreaEl}
                onHide={() => setBlameEnabled(false)}
                onOpenCommit={onOpenCommit}
              />
              <ReviewRail editor={editor} rail={binding.rail} marks={layer.marks} />
              {layer.overlays}
            </EditorViewport>
            {layer.footer && (
              <div className="flex shrink-0 justify-end border-t border-edge/6 px-3 py-1">
                {layer.footer}
              </div>
            )}
          </div>
          {/* Rendered preview overlays the editor (kept mounted underneath so
            toggling back to the source preserves scroll, cursor, and comment state). */}
          {kind && previewing && (
            <div
              ref={cover.ref}
              role="group"
              aria-label="Rendered preview"
              tabIndex={-1}
              className="absolute inset-0 z-30 outline-none"
            >
              <BufferPreview
                binding={binding}
                kind={kind}
                cwd={cwd}
                filePath={filePath}
                version={version}
                textIsVersions={isAttached}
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

/** The rendered preview of the buffer as it is now, unsaved edits included. */
function BufferPreview({
  binding,
  ...frame
}: { binding: PaneBinding } & Omit<React.ComponentProps<typeof PreviewFrame>, 'text'>) {
  const text = useSignal(binding.buffer.text);
  return <PreviewFrame {...frame} text={text} />;
}
