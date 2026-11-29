import type { IDisposable, editor as monacoEditor } from 'monaco-editor';
import { isReplyDraft } from '@shared/diffComments';
import { isPrScope } from '@shared/prScope';
import { createSignal, type Signal } from '@renderer/features/editor';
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
 * The comments on one text model, each tracked by a decoration on it, so its
 * lines follow typing. The one place a stored comment becomes a live one
 * (`live`), and one per model however many panes show it (`trackRanges`):
 * two panes on a file read the same lines, and neither writes over the other.
 *
 * The store is the truth for what exists, and learns where as it changes:
 * lines an edit moved go to it at once (it saves them shortly after), so a
 * pane that opens the file later, a reload of the file (which collapses the
 * decorations) and the next session all anchor from where the comment is
 * now. Except in a PR's view, whose content is frozen: there the store's
 * range wins, so an agent that moves its draft moves the decoration too, and
 * a decoration clamped to a shorter file never overwrites a draft's anchor.
 */
function createRangeTracker(model: Model, { taskId, filePath, scope }: Tracked) {
  const live: Signal<LiveComment[]> = createSignal(NO_LIVE);
  const frozen = isPrScope(scope);
  /** The store's comments were anchored on the model, and are kept equal since. */
  let hydrated = false;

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

  /** A tracking decoration on the stored lines, clamped to the file. */
  const track = (c: DiffComment, replaces: string[] = []) => {
    const lineCount = model.getLineCount();
    const startLine = Math.min(Math.max(1, c.startLine), lineCount);
    const endLine = Math.min(Math.max(startLine, c.endLine), lineCount);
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

  /** The store's removals, additions and edits, onto what is live. */
  const reconcile = (from: readonly DiffComment[]) => {
    const fresh = new Map(from.map((c) => [c.id, c]));
    const current = live.get();
    const gone = current.filter((c) => !fresh.has(c.id));
    untrack(gone);
    let changed = gone.length > 0;
    const next = current.flatMap((c) => {
      const now = fresh.get(c.id);
      if (!now) return [];
      fresh.delete(c.id);
      const moved = frozen && (now.startLine !== c.startLine || now.endLine !== c.endLine);
      if (
        !moved &&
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
      const { decorationId, startLine, endLine } = c;
      const at = moved ? track(now, [decorationId]) : { decorationId, startLine, endLine };
      return [{ ...c, ...now, ...at }];
    });
    // What reached the store from outside the editor (an agent's draft, a
    // reload after a submit), and what a composer just added.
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
    } else if (hydrated) reconcile(from);
    else hydrate(from);
  };

  const listeners: IDisposable[] = [
    model.onDidChangeContent((e) => {
      const from = stored();
      if (!from) return;
      // A wholesale swap (a file's load) reaches the model as one edit that
      // shoves every decoration onto the last line: anchor again from the
      // store, which has the lines as typing last moved them.
      if (isFullModelReplace(e, model.getValue())) {
        hydrate(from);
        return;
      }
      // Typing drops a comment whose whole block it deleted (its ranges and
      // the edit's are both in the pre-edit lines); each removal comes back
      // through the store (`follow`), which untracks it.
      const deleted = commentsDeletedByEdit(
        live.get(),
        e.changes.map((ch) => ({
          startLine: ch.range.startLineNumber,
          startColumn: ch.range.startColumn,
          endLine: ch.range.endLineNumber,
          text: ch.text,
        })),
      );
      for (const id of deleted) useCommentsStore.getState().remove(id);
      // And moves the rest: the lines it moved go to the store as they do.
      const before = live.get();
      const after = projectRanges(before, read);
      const moved = after.filter(
        (c, i) => c.startLine !== before[i]!.startLine || c.endLine !== before[i]!.endLine,
      );
      if (moved.length === 0) return;
      publish(after);
      if (!frozen) useCommentsStore.getState().moveRanges(filePath, moved);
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
