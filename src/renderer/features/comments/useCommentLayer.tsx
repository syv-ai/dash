import { useMemo, type ReactNode } from 'react';
import type { DiffComment, DiffCommentKind } from '@shared/diffComments';
import { noteActions, type NoteAction } from './noteHere';
import {
  useSignal,
  type Compose,
  type NoComment,
  type PaneSurface,
  type RailMarkSource,
} from '@renderer/features/editor';
import type { CommentsBinding } from './binding/commentsBinding';
import { commentMarks } from './commentMarks';
import { commentScope, scopeLabel } from './commentScope';
import { useCommentsStore } from './commentsStore';
import { CommentOverlay } from './overlay/CommentOverlay';
import { commentsPrompt, sendPrompt } from './sendComments';

const NO_COMMENTS: Record<string, DiffComment[]> = {};

/** What the view a file shows in decides about the notes and comments
 *  written on it: a PR's view has its own answers, any other the plain ones. */
export interface CommentPolicy {
  newKind: DiffCommentKind;
  /** Pick what new ones are; null where everything is a note. */
  setNewKind: ((kind: DiffCommentKind) => void) | null;
  /** Why only a note can be written here; null where a comment can too. */
  noComment: NoComment | null;
  canPromote: boolean;
  /** The commit new line drafts are written on (a PR's head), or null. */
  commit: string | null;
  /** The composer's submit label: for a new one, or an edit of `editingKind`. */
  submitLabel(editingKind: DiffCommentKind | undefined): string;
}

/** A file's notes and comments, for the pane's slots (the editor's `PaneLayers`). */
export interface CommentLayer {
  /** Comments are on here: the store shows this pane's task's. */
  enabled: boolean;
  /** That task's comments by file; none while off. */
  byFile: Record<string, DiffComment[]>;
  /** How many the open view holds, across its files. */
  count: number;
  /** Write one on the lines a right-click names, or on the file; absent while off. */
  compose: Compose | undefined;
  /** The header's Note on this file: what it does now; absent while it can't (comments off, the code not shown). */
  noteOnFile: (() => void) | undefined;
  /** The file has some: their icons need the gutter's room. */
  gutter: boolean;
  /** The review rail's marks for them, at their live lines. */
  marks: readonly RailMarkSource[];
  overlay: ReactNode;
}

/** The notes and comments on the file a pane shows, for its slots: the binding's live lines
 *  and composer, drawn, with the view's policy for what a new one is. */
export function useCommentLayer(
  pane: PaneSurface,
  policy: CommentPolicy,
  binding: CommentsBinding,
): CommentLayer {
  const { activeTaskId, view, language, area, editor } = pane;
  // The store holds the active task's comments: they belong here only while
  // this is that task's folder (activeTaskId is null otherwise).
  const enabled = useCommentsStore((s) => !s.disabled && s.taskId === activeTaskId);
  const storedByFile = useCommentsStore((s) => s.byFile);
  const byFile = enabled ? storedByFile : NO_COMMENTS;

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

  // Read here, not only in the overlay: the pane renders with them, and its
  // binding puts the view zones under what that render drew.
  const liveComments = useSignal(binding.live);
  const fileNotes = useSignal(binding.fileNotes);
  const composer = useSignal(binding.composer);
  const editingId = composer.editing?.id;
  const editingKind = editingId
    ? (liveComments.find((c) => c.id === editingId) ?? fileNotes.find((c) => c.id === editingId))
        ?.kind
    : undefined;

  // The context menu's Add comment / Add note, here or on the file: the
  // composer there, its kind preset (in a PR view the pick sticks, as the
  // switch's does).
  const { newKind, setNewKind, noComment, commit } = policy;
  const compose = useMemo<Compose | undefined>(
    () =>
      enabled
        ? {
            noComment,
            onCompose: (target, kind) => {
              setNewKind?.(kind);
              binding.compose(target);
            },
          }
        : undefined,
    [enabled, setNewKind, noComment, binding],
  );

  const marks = useMemo(() => commentMarks(liveComments), [liveComments]);
  const store = useCommentsStore.getState;
  const submit = (text: string) => binding.submit(text, { kind: newKind, commit });
  /** One note or comment to the agent, with its live range and code. */
  const send = (id: string) => {
    const prompt = activeTaskId && commentsPrompt([id], binding.promptContext(language));
    if (activeTaskId && prompt) void sendPrompt(activeTaskId, prompt, [id]);
  };
  const onNoteAction = (action: NoteAction, c: DiffComment) => {
    if (action === 'edit') binding.beginEdit(c);
    else if (action === 'send') send(c.id);
    else if (action === 'promote') store().setKind(c.id, 'comment');
    else if (action === 'demote') store().setKind(c.id, 'note');
    else store().remove(c.id);
  };

  return {
    enabled,
    byFile,
    count,
    compose,
    // From this render's surface: the binding hears of a load or the preview
    // only once the render is in the page.
    noteOnFile:
      enabled && editor && pane.isFileLoaded && !pane.previewing
        ? () => binding.noteOnFile()?.()
        : undefined,
    gutter: liveComments.length > 0,
    marks,
    overlay: (
      <CommentOverlay
        binding={binding}
        editor={editor}
        area={area}
        scopeLabel={tag}
        onDeleteComment={(id) => store().remove(id)}
        onReopenComment={(id) => store().markUnsent(id)}
        onPromoteComment={policy.canPromote ? (id) => store().setKind(id, 'comment') : undefined}
        onDemoteComment={(id) => store().setKind(id, 'note')}
        draftSubmitLabel={policy.submitLabel(editingKind)}
        draftKind={{ value: newKind, onChange: setNewKind }}
        onSendNowDraft={
          activeTaskId
            ? (text) => {
                // An edit's comment is the one edited; a fresh one's, the one added.
                const edited = binding.composer.get().editing?.id ?? null;
                const id = submit(text) ?? edited;
                if (id) send(id);
              }
            : undefined
        }
        noteActions={(c) =>
          noteActions(c, { canSend: activeTaskId !== null, canPromote: policy.canPromote })
        }
        onNoteAction={onNoteAction}
        prHead={commit}
        onAnchorComment={(id) => commit && store().setCommit(id, commit)}
        onSubmitDraft={submit}
      />
    ),
  };
}
