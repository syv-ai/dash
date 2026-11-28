import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import type { DiffComment, DiffCommentKind } from '@shared/types';
import type { Compose, PaneSurface, RailMarkSource } from '@renderer/features/editor';
import { commentMarks } from './commentMarks';
import { commentScope, scopeLabel } from './commentScope';
import { useCommentsStore } from './commentsStore';
import { CommentOverlay } from './overlay/CommentOverlay';
import type { LiveComment } from './types';
import { useCommentBands } from './useCommentBands';
import { useCommentDraft } from './useCommentDraft';
import { useCommentPrompt } from './useCommentPrompt';
import { useCommentShades } from './useCommentShades';
import { useFileComments } from './useFileComments';
import { useGutterSelection } from './useGutterSelection';

const NO_COMMENTS: Record<string, DiffComment[]> = {};

/** What the view a file shows in decides about the notes and comments
 *  written on it: a PR's view has its own answers, any other the plain ones. */
export interface CommentPolicy {
  /** What a new one written here is. */
  newKind: DiffCommentKind;
  /** Pick what new ones are; null where everything is a note. */
  setNewKind: ((kind: DiffCommentKind) => void) | null;
  /** A comment, not only a note, can be written here. */
  canComment: boolean;
  /** A note can be made a comment here. */
  canPromote: boolean;
  /** The commit new line drafts are written on (a PR's head), or null. */
  commit: string | null;
  /** The composer's submit label: for a new one, or an edit of `editingKind`. */
  submitLabel(editingKind: DiffCommentKind | undefined): string;
}

/** A file's notes and comments, for the pane's slots (the editor's `PaneLayers`). */
export interface CommentLayer {
  /** Comments are on here: the store holds this pane's task's. */
  enabled: boolean;
  /** That task's comments by file; none while off. */
  byFile: Record<string, DiffComment[]>;
  /** How many the open view holds, across its files. */
  count: number;
  /** Write one on the lines a right-click names; absent while off. */
  compose: Compose | undefined;
  /** The file has some: their icons need the gutter's room. */
  gutter: boolean;
  /** The review rail's marks for them, at their live lines. */
  marks: readonly RailMarkSource[];
  /** The bubbles, their gutter icons and the composer, over the code. */
  overlay: ReactNode;
}

/**
 * The notes and comments on the file a pane shows: their decorations on its
 * lines, the gutter's drag to write one, the composer, the bubbles, the jump
 * to one, and sending one to the agent. The pane lends its editor
 * (`PaneSurface`); what comes back fills its slots.
 */
export function useCommentLayer(pane: PaneSurface, policy: CommentPolicy): CommentLayer {
  const {
    activeTaskId,
    filePath,
    view,
    isFileLoaded,
    loadId,
    language,
    diffEditor,
    modifiedEditor,
    monaco,
    area,
    revealCommentId,
    onClearReveal,
  } = pane;
  // The store holds the active task's comments: they belong here only while
  // this is that task's folder (activeTaskId is null otherwise).
  const enabled = useCommentsStore((s) => !s.disabled && s.taskId === activeTaskId);
  const storedByFile = useCommentsStore((s) => s.byFile);
  const byFile = enabled ? storedByFile : NO_COMMENTS;
  // Lifted out of CommentOverlay so the band-rendering effect can also
  // intensify the rows owned by the hovered comment (bidirectional
  // hover-highlight).
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Comments anchor to the view's content state: 'live' (working/branch share
  // the working file) vs 'commit:<hash>'. The editor shows only this scope's
  // comments; the menu spans all scopes (grouped by view).
  const scope = commentScope(view);
  // Origin tag on bubbles whenever the open view isn't the plain working tree
  // (a PR view tags each one note or comment instead).
  const tag = view.kind === 'working' || view.kind === 'pr' ? undefined : scopeLabel(scope);
  const count = useMemo(() => {
    let n = 0;
    for (const list of Object.values(byFile)) for (const c of list) if (c.viewScope === scope) n++;
    return n;
  }, [byFile, scope]);

  const { pendingRange, setPendingRange, dragging } = useGutterSelection(
    modifiedEditor,
    monaco,
    enabled,
  );
  // A fresh load is on screen: the previous file's composer goes (state
  // adjusted as the load changes, in the render that sees it).
  const [shownLoad, setShownLoad] = useState({ loadId, diffEditor });
  if (shownLoad.loadId !== loadId || shownLoad.diffEditor !== diffEditor) {
    setShownLoad({ loadId, diffEditor });
    if (loadId !== 0) setPendingRange(null);
  }

  // Owns Monaco decoration lifecycle for the current filePath. Hydration
  // and snapshot are both scoped via closure inside the hook, which kills
  // the previous file-ref-races (the source of the phantom-comment bug).
  const binding = useFileComments({
    enabled,
    filePath,
    isFileLoaded,
    editor: diffEditor,
    monaco,
    scope,
    newKind: policy.newKind,
    commit: policy.commit,
  });
  const liveComments = binding.liveComments;
  const shadeById = useCommentShades(liveComments);

  // Scroll to a live comment + select + focus. Returns true on a successful
  // jump so callers can clear handoff tokens conditionally.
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

  // Selection highlight
  const selectionDecorations = useRef<monacoEditor.IEditorDecorationsCollection | null>(null);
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
    disabled: !enabled,
    hoveredCommentId: hoveredId,
  });

  // In-progress comment (fresh-create vs dbl-click-to-edit) state.
  const draft = useCommentDraft({ modifiedEditor, setPendingRange, binding });

  // When a fresh comment draft opens, scroll its anchor line into the centre so
  // there's room above for the bubble (which renders above the line). Without
  // this, a draft placed on the last line(s) of a file is clipped at the editor's
  // bottom with no way to scroll to it (scrollBeyondLastLine is off). Deferred a
  // frame so the bubble's view-zone exists and the reveal accounts for it.
  useEffect(() => {
    if (dragging || !pendingRange || draft.editingId || !modifiedEditor || !monaco) return;
    const raf = requestAnimationFrame(() => {
      modifiedEditor.revealLineInCenter(pendingRange.start, monaco.editor.ScrollType.Smooth);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingRange, dragging, draft.editingId, modifiedEditor, monaco]);

  // One comment to the agent, with its live range and code ("Send now").
  const sendComment = useCommentPrompt({
    activeTaskId,
    filePath,
    modifiedEditor,
    monaco,
    liveComments,
    language,
    scope,
  });

  const editingKind = draft.editingId
    ? liveComments.find((c) => c.id === draft.editingId)?.kind
    : undefined;

  // The context menu's Add comment / Add note here: the composer on those
  // lines, its kind preset (in a PR view the pick sticks, as the switch's does).
  const { setNewKind, canComment, commit } = policy;
  const compose = useMemo<Compose | undefined>(
    () =>
      enabled
        ? {
            canComment,
            onCompose: (lines, kind) => {
              setNewKind?.(kind);
              setPendingRange(lines);
            },
          }
        : undefined,
    [enabled, setNewKind, canComment, setPendingRange],
  );

  const marks = useMemo(() => commentMarks(liveComments), [liveComments]);
  const store = useCommentsStore.getState;
  const shownRange = dragging ? null : pendingRange;

  return {
    enabled,
    byFile,
    count,
    compose,
    gutter: liveComments.length > 0,
    marks,
    overlay: (
      <CommentOverlay
        liveComments={liveComments}
        shadeById={shadeById}
        scopeLabel={tag}
        modifiedEditor={modifiedEditor}
        monaco={monaco}
        area={area}
        hoveredId={hoveredId}
        onHoveredIdChange={setHoveredId}
        onEditComment={draft.beginEdit}
        onDeleteComment={binding.remove}
        onReopenComment={(id) => store().markUnsent(id)}
        onPromoteComment={policy.canPromote ? (id) => store().setKind(id, 'comment') : undefined}
        onDemoteComment={(id) => store().setKind(id, 'note')}
        draftSubmitLabel={policy.submitLabel(editingKind)}
        draftKind={{ value: policy.newKind, onChange: setNewKind }}
        onSendNowDraft={
          activeTaskId
            ? (text) => {
                const id = draft.submit(text, shownRange);
                if (id) sendComment(id);
              }
            : undefined
        }
        prHead={commit}
        onAnchorComment={(id) => commit && store().setCommit(id, commit)}
        pendingRange={shownRange}
        pendingText={draft.pendingText}
        editingId={draft.editingId}
        onSubmitDraft={(text) => draft.submit(text, shownRange)}
        onCancelDraft={draft.cancel}
      />
    ),
  };
}
