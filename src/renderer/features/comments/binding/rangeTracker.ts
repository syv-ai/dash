import type { IDisposable, editor as monacoEditor } from 'monaco-editor';
import { isReplyDraft, linesOf, sameLines } from '@shared/diffComments';
import type { DiffCommentLines } from '@shared/types';
import { createSignal, type Signal } from '@renderer/features/editor';
import { WORKING_SCOPE } from '../commentScope';
import { useCommentsStore } from '../commentsStore';
import {
  commentsDeletedByEdit,
  isFullModelReplace,
  projectRanges,
  type RangeReader,
} from '../liveProjection';
import type { DiffComment, LiveComment } from '../types';

type Model = monacoEditor.ITextModel;

/** No live comments: one array, so an empty file publishes nothing new. */
export const NO_LIVE: LiveComment[] = [];

/** Whose comments a model carries: a task's, on one file, in one view scope. */
export interface Tracked {
  taskId: string;
  filePath: string;
  /** The content state the view anchors to ('live', 'commit:<hash>', a PR's). */
  scope: string;
}

/** A model's comments at their live lines, for one of the panes showing it. */
export interface RangeTracker {
  live: Signal<LiveComment[]>;
  /** This pane no longer shows the model; the last one out ends the tracking. */
  release(): void;
}

/**
 * The comments on one text model, each on a decoration of its lines. The one
 * place a stored comment becomes a live one (`live`), and one per model
 * however many panes show it (`trackRanges`): two panes on a file read the
 * same lines.
 *
 * The store says what exists and where; the decorations are kept on its
 * lines (clamped to the file), so a move from outside (an agent's, a revert
 * of unsaved edits) is followed in every scope. What an edit of the model
 * does depends on the scope (D98):
 * - the working tree's comments move with the text. The store is told at
 *   once, and keeps the moves beside the buffer until it is saved. One whose
 *   lines an edit deleted is hidden, and back when an undo returns the
 *   buffer to the version before that edit;
 * - a commit's and a PR's comments are anchored to content that does not
 *   change, also when the model shown is the working file (a PR's live
 *   view): an edit moves or deletes none of them.
 */
function createRangeTracker(model: Model, { taskId, filePath, scope }: Tracked) {
  const live: Signal<LiveComment[]> = createSignal(NO_LIVE);
  const buffer = model.uri.toString();
  const followsEdits = scope === WORKING_SCOPE;
  /** The store's comments were anchored on the model, and are kept equal since. */
  let hydrated = false;
  /** The comments edits hid, by where they were and the buffer's version
   *  before the edit: the version an undo of it returns to. */
  const hidden = new Map<string, DiffCommentLines & { version: number }>();
  /** The buffer's version as of the last edit seen. */
  let version = model.getAlternativeVersionId();

  const publish = (next: LiveComment[]) => live.set(next.length > 0 ? next : NO_LIVE);

  /** The store's comments on these lines, or null while it holds another
   *  task's or is still loading. Reply drafts belong to their PR thread's
   *  card, not to lines. */
  const stored = (): DiffComment[] | null => {
    const s = useCommentsStore.getState();
    if (s.disabled || s.taskId !== taskId || !s.isReady) return null;
    return (s.byFile[filePath] ?? []).filter((c) => c.viewScope === scope && !isReplyDraft(c));
  };

  const read: RangeReader = (decorationId) => {
    const r = model.getDecorationRange(decorationId);
    return r ? { startLine: r.startLineNumber, endLine: r.endLineNumber } : null;
  };

  /** The stored lines as the file has them: a comment past its end sits on
   *  its last line. */
  const clamp = (c: DiffCommentLines): DiffCommentLines => {
    const lineCount = model.getLineCount();
    const startLine = Math.min(Math.max(1, c.startLine), lineCount);
    return { startLine, endLine: Math.min(Math.max(startLine, c.endLine), lineCount) };
  };

  /** A decoration on the stored lines, in place of `replaces`. */
  const track = (c: DiffCommentLines, replaces: string[] = []) => {
    const { startLine, endLine } = clamp(c);
    const [decorationId] = model.deltaDecorations(replaces, [
      {
        range: { startLineNumber: startLine, startColumn: 1, endLineNumber: endLine, endColumn: 1 },
        options: { isWholeLine: true, stickiness: 1 },
      },
    ]);
    return { startLine, endLine, decorationId: decorationId! };
  };

  const untrack = (comments: readonly LiveComment[]) => {
    if (comments.length > 0) {
      model.deltaDecorations(
        comments.map((c) => c.decorationId),
        [],
      );
    }
  };

  /** Decorations made again from the store, whatever the current ones say:
   *  the first time, and after a wholesale content swap. */
  const hydrate = (from: readonly DiffComment[]) => {
    untrack(live.get());
    publish(from.map((c) => ({ ...c, ...track(c) })));
    hydrated = true;
  };

  /** What is live made equal to the store: its removals, additions and
   *  edits, and each decoration on the store's lines. Compared as clamped,
   *  so a comment past the end of a short file is not tracked again on
   *  every change. */
  const reconcile = (from: readonly DiffComment[]) => {
    const fresh = new Map(from.map((c) => [c.id, c]));
    // One the store shows again (its edits were given up) is no longer hidden.
    for (const id of fresh.keys()) hidden.delete(id);
    const current = live.get();
    const gone = current.filter((c) => !fresh.has(c.id));
    untrack(gone);
    let changed = gone.length > 0;
    const next = current.flatMap((c) => {
      const now = fresh.get(c.id);
      if (!now) return [];
      fresh.delete(c.id);
      const want = clamp(now);
      const at = read(c.decorationId);
      const onLines = !!at && sameLines(at, want);
      if (
        onLines &&
        sameLines(c, want) &&
        now.text === c.text &&
        now.sent === c.sent &&
        now.author === c.author &&
        now.kind === c.kind &&
        now.updatedAt === c.updatedAt &&
        now.commit === c.commit
      ) {
        return [c];
      }
      changed = true;
      const { decorationId } = c;
      return [{ ...now, ...(onLines ? { ...want, decorationId } : track(now, [decorationId])) }];
    });
    // What reached the store from outside the editor (an agent's draft, a
    // reload after a submit), what a composer just added, and what an undo
    // brought back.
    for (const c of fresh.values()) {
      next.push({ ...c, ...track(c) });
      changed = true;
    }
    if (changed) publish(next);
  };

  const follow = () => {
    const from = stored();
    if (!from) {
      untrack(live.get());
      publish(NO_LIVE);
      hydrated = false;
      hidden.clear();
    } else if (hydrated) reconcile(from);
    else hydrate(from);
  };

  /** An edit of the working file: its comments go where their lines went. */
  const moveWithEdit = (e: monacoEditor.IModelContentChangedEvent, before: number) => {
    const was = live.get();
    // Both the comments' ranges and the edit's are in the pre-edit lines.
    const deleted = commentsDeletedByEdit(
      was,
      e.changes.map((ch) => ({
        startLine: ch.range.startLineNumber,
        startColumn: ch.range.startColumn,
        endLine: ch.range.endLineNumber,
        text: ch.text,
      })),
    );
    for (const id of deleted) {
      hidden.set(id, { ...linesOf(was.find((c) => c.id === id)!), version: before });
    }
    // An undo back to the version before an edit hid them: where they were.
    const restored = [...hidden].filter(
      ([id, h]) => h.version === version && !deleted.includes(id),
    );
    for (const [id] of restored) hidden.delete(id);

    untrack(was.filter((c) => deleted.includes(c.id)));
    const kept = was.filter((c) => !deleted.includes(c.id));
    const after = projectRanges(kept, read);
    const moved = after.filter((c, i) => !sameLines(c, kept[i]!));
    if (moved.length === 0 && deleted.length === 0 && restored.length === 0) return;
    if (moved.length > 0 || deleted.length > 0) publish(after);
    // The restored come back through the store (`follow`), which has the rows.
    useCommentsStore.getState().moveRanges(buffer, filePath, {
      moved: [...moved, ...restored.map(([id, h]) => ({ id, ...linesOf(h) }))],
      hidden: deleted,
    });
  };

  const listeners: IDisposable[] = [
    model.onDidChangeContent((e) => {
      const before = version;
      version = model.getAlternativeVersionId();
      const from = stored();
      if (!from) return;
      // A wholesale swap (a file's load) shoves every decoration onto the
      // last line, and ends the undo history: anchor again from the store.
      if (isFullModelReplace(e, model.getValue())) {
        hidden.clear();
        hydrate(from);
      } else if (followsEdits) moveWithEdit(e, before);
      // Anchored: the edit moved the decorations, the store's lines stand.
      else reconcile(from);
    }),
  ];
  const unsubscribe = useCommentsStore.subscribe(follow);
  follow();

  return {
    live,
    dispose(): void {
      unsubscribe();
      for (const listener of listeners) listener.dispose();
      untrack(live.get());
      publish(NO_LIVE);
    },
  };
}

type Entry = { tracker: ReturnType<typeof createRangeTracker>; holders: number };
/** The trackers under way, by model and by whose comments they track: a
 *  model shown in two view scopes carries each scope's comments. */
const trackers = new WeakMap<Model, Map<string, Entry>>();

/**
 * The tracker of `tracked`'s comments on `model`, shared by every pane that
 * shows them there: started for the first, ended when the last lets go.
 */
export function trackRanges(model: Model, tracked: Tracked): RangeTracker {
  const key = `${tracked.taskId}\0${tracked.filePath}\0${tracked.scope}`;
  let onModel = trackers.get(model);
  if (!onModel) trackers.set(model, (onModel = new Map()));
  let entry = onModel.get(key);
  if (!entry)
    onModel.set(key, (entry = { tracker: createRangeTracker(model, tracked), holders: 0 }));
  entry.holders++;
  const mine = entry;
  let released = false;
  return {
    live: mine.tracker.live,
    release() {
      if (released) return;
      released = true;
      if (--mine.holders > 0) return;
      onModel.delete(key);
      mine.tracker.dispose();
    },
  };
}
