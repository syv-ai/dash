import type { editor as monacoEditor } from 'monaco-editor';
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
  live: Pick<Signal<LiveComment[]>, 'get' | 'subscribe'>;
  /** The buffer these comments move with, while it has unsaved edits: one
   *  written now is on the buffer's lines, not yet the file's. */
  unsavedBuffer(): string | undefined;
  /** This pane no longer shows the model. */
  release(): void;
}

/**
 * The comments on one text model, each on a decoration of its lines. The one
 * place a stored comment becomes a live one (`live`), and one per model
 * however many panes show it: two panes on a file read the same lines.
 *
 * The store says what exists and where; the decorations are kept on its
 * lines (clamped to the file), so a move from outside (an agent's, a revert
 * of unsaved edits) is followed in every scope. `of` names whose comments
 * they are now (null: none). What an edit of the model does depends on the
 * scope (D98):
 * - the working tree's comments move with the text (`followsEdits`). The
 *   store is told at once, with the buffer's version before and after: it
 *   keeps the moves beside the buffer until it is saved, hides a comment
 *   whose lines the edit deleted, and shows it again when an undo returns
 *   the buffer to the version before that edit;
 * - a commit's and a PR's comments are anchored to content that does not
 *   change, also when the model shown is the working file (a PR's live
 *   view): an edit moves or deletes none of them.
 */
function createRangeTracker(model: Model, of: () => Tracked | null, followsEdits: boolean) {
  const live: Signal<LiveComment[]> = createSignal(NO_LIVE);
  const buffer = model.uri.toString();
  /** The store's comments were anchored on the model, and are kept equal since. */
  let hydrated = false;
  /** The buffer's versions as of the last edit seen: the one an undo returns
   *  to, and the one that only grows. */
  let version = model.getAlternativeVersionId();
  let seen = model.getVersionId();
  /** What waits for the edit under way to be seen (`afterEdit`). */
  let waiting: Array<() => void> = [];

  const publish = (next: LiveComment[]) => live.set(next.length > 0 ? next : NO_LIVE);

  /** The store's comments on these lines, or null while it holds another
   *  task's or is still loading. Reply drafts belong to their PR thread's
   *  card, not to lines. */
  const stored = (): DiffComment[] | null => {
    const s = useCommentsStore.getState();
    const whose = of();
    if (!whose || s.disabled || s.taskId !== whose.taskId || !s.isReady) return null;
    return (s.byFile[whose.filePath] ?? []).filter(
      (c) => c.viewScope === whose.scope && !isReplyDraft(c),
    );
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
    untrack(was.filter((c) => deleted.includes(c.id)));
    const kept = was.filter((c) => !deleted.includes(c.id));
    const after = projectRanges(kept, read);
    const moved = after.filter((c, i) => !sameLines(c, kept[i]!));
    if (moved.length > 0 || deleted.length > 0) publish(after);
    // One an undo brings back comes through the store (`follow`), which has
    // the row.
    useCommentsStore
      .getState()
      .moveRanges(buffer, { moved, hidden: deleted, before, now: version });
  };

  const listener = model.onDidChangeContent((e) => {
    const before = version;
    version = model.getAlternativeVersionId();
    seen = model.getVersionId();
    const from = stored();
    if (from) {
      // A wholesale swap (a file's load) shoves every decoration onto the
      // last line, and ends the undo history: anchor again from the store.
      if (isFullModelReplace(e, model.getValue())) hydrate(from);
      else if (followsEdits) moveWithEdit(e, before);
      // Anchored: the edit moved the decorations, the store's lines stand.
      else reconcile(from);
    }
    const ready = waiting;
    waiting = [];
    for (const run of ready) run();
  });
  const unsubscribe = useCommentsStore.subscribe(follow);
  follow();

  return {
    live,
    /** Each comment's lines on the model now. */
    lines(): Map<string, DiffCommentLines> {
      return new Map(projectRanges(live.get(), read).map((c) => [c.id, linesOf(c)]));
    },
    /** Run `fn` once the model's last edit has been seen here: at once,
     *  unless the edit is still being told to its listeners. */
    afterEdit(fn: () => void): void {
      if (model.getVersionId() === seen) fn();
      else waiting.push(fn);
    },
    dispose(): void {
      unsubscribe();
      listener.dispose();
      untrack(live.get());
      publish(NO_LIVE);
      for (const run of waiting.splice(0)) run();
    },
  };
}

type Tracker = ReturnType<typeof createRangeTracker>;

// ── The working tree's comments: tracked for the model's life (D99) ──

/** The working file models open now, by uri, each with its tracker. */
const working = new Map<string, { model: Model; tracker: Tracker; isDirty(): boolean }>();

/** What the editor's registry knows of a working file. */
export interface WorkingFiles {
  /** The file at `uri` as a path in `taskId`'s folder; null outside it. */
  fileIn(taskId: string, uri: string): string | null;
  /** The file at `uri` has unsaved edits. */
  isDirty(uri: string): boolean;
}

/**
 * Track the working tree's comments on every working file's model, from its
 * opening to its closing: whichever view the panes on it show (a PR's live
 * view edits the same file) and whether or not one shows it (a rename across
 * files edits a file in a background tab). They are the loaded task's, on
 * the file the model is in that task's folder. Returns what the editor's
 * working-model feed calls.
 */
export function workingRanges({ fileIn, isDirty }: WorkingFiles) {
  return {
    opened(model: Model): void {
      const uri = model.uri.toString();
      if (working.has(uri)) return;
      const of = (): Tracked | null => {
        const { taskId } = useCommentsStore.getState();
        const filePath = taskId ? fileIn(taskId, uri) : null;
        return taskId && filePath ? { taskId, filePath, scope: WORKING_SCOPE } : null;
      };
      const tracker = createRangeTracker(model, of, true);
      working.set(uri, { model, tracker, isDirty: () => isDirty(uri) });
    },
    closed(model: Model): void {
      const uri = model.uri.toString();
      const entry = working.get(uri);
      if (entry?.model !== model) return;
      working.delete(uri);
      entry.tracker.dispose();
    },
  };
}

/**
 * `buffer`'s unsaved edits are gone. Tell `drop`, with where the buffer's
 * model has each of its comments, once the tracker has seen the edit that
 * ended them (an undo back to the saved text says so while it is still
 * being told to the model's listeners); with nothing for a model that is
 * closed.
 */
export function afterDiscard(
  buffer: string,
  drop: (placed?: ReadonlyMap<string, DiffCommentLines>) => void,
): void {
  const tracker = working.get(buffer)?.tracker;
  if (!tracker) drop();
  else tracker.afterEdit(() => drop(tracker.lines()));
}

// ── Anchored comments: tracked while a pane shows them ──

type Entry = { tracker: Tracker; holders: number };
/** The anchored trackers under way, by model and by whose comments they
 *  track: a model shown in two view scopes carries each scope's comments. */
const anchored = new WeakMap<Model, Map<string, Entry>>();

/**
 * `tracked`'s comments on `model`, for a pane that shows them there. The
 * working tree's on a working file are the model's own (`workingRanges`):
 * the pane reads them while the store holds its task. The rest (a commit's,
 * a PR's, a working view of a file that is gone) are anchored: one tracker
 * shared by the panes showing them, started for the first, ended when the
 * last lets go.
 */
export function trackRanges(model: Model, tracked: Tracked): RangeTracker {
  const own = tracked.scope === WORKING_SCOPE ? working.get(model.uri.toString()) : undefined;
  if (own?.model === model) {
    const { live } = own.tracker;
    const mine = () => useCommentsStore.getState().taskId === tracked.taskId;
    return {
      live: { get: () => (mine() ? live.get() : NO_LIVE), subscribe: live.subscribe },
      unsavedBuffer: () => (own.isDirty() ? model.uri.toString() : undefined),
      release() {},
    };
  }
  const key = `${tracked.taskId}\0${tracked.filePath}\0${tracked.scope}`;
  let onModel = anchored.get(model);
  if (!onModel) anchored.set(model, (onModel = new Map()));
  let entry = onModel.get(key);
  if (!entry) {
    const tracker = createRangeTracker(model, () => tracked, false);
    onModel.set(key, (entry = { tracker, holders: 0 }));
  }
  entry.holders++;
  const mine = entry;
  let released = false;
  return {
    live: mine.tracker.live,
    unsavedBuffer: () => undefined,
    release() {
      if (released) return;
      released = true;
      if (--mine.holders > 0) return;
      onModel.delete(key);
      mine.tracker.dispose();
    },
  };
}
