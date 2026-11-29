import { isPrScope } from '@shared/prScope';
import type { BoundEditor, Signal } from '@renderer/features/editor';
import { useCommentsStore } from '../commentsStore';
import {
  commentsDeletedByEdit,
  isFullModelReplace,
  projectRanges,
  rangesEqual,
  type RangeReader,
} from '../liveProjection';
import type { DiffComment, LiveComment } from '../types';

/** No live comments: one array, so an empty file publishes nothing new. */
export const NO_LIVE: LiveComment[] = [];

/** What the widget shows now, as far as its comments go. */
export interface FileTarget {
  filePath: string;
  /** The content state the view anchors to ('live', 'commit:<hash>', a PR's). */
  scope: string;
  /** The file's load is on screen and the store has the task's comments. */
  ready: boolean;
  /** The store's comments on these lines: this file's, in this scope. */
  stored: readonly DiffComment[];
}

/**
 * The comments of the file a widget shows, each tracked by a decoration on
 * the modified model, so its lines follow typing. The one place a stored
 * comment becomes a live one (`live`): hydrated from the store once per
 * file and scope on screen, kept equal to the store after that (`show`),
 * re-projected as the content changes, and written back as ranges when the
 * file leaves (`snapshot`). The store is the truth for what exists; the
 * decorations are the truth for where, except in a PR's view, whose content
 * is frozen: there the store's range wins, so an agent that moves its draft
 * moves the decoration too.
 */
export function fileComments(editor: BoundEditor, live: Signal<LiveComment[]>) {
  const { modified, monaco } = editor;
  /** The file and scope hydrated on the model now; '' for none. */
  let hydrated = '';
  let target: FileTarget = { filePath: '', scope: '', ready: false, stored: [] };

  const publish = (next: LiveComment[]) => live.set(next.length > 0 ? next : NO_LIVE);

  const reader = (): RangeReader => {
    const model = modified.getModel();
    return (decorationId) => {
      const r = model?.getDecorationRange(decorationId);
      return r ? { startLine: r.startLineNumber, endLine: r.endLineNumber } : null;
    };
  };

  type Model = NonNullable<ReturnType<typeof modified.getModel>>;
  /** A tracking decoration on the stored lines, clamped to the file. */
  const track = (model: Model, c: DiffComment, replaces: string[] = []) => {
    const lineCount = model.getLineCount();
    const startLine = Math.min(Math.max(1, c.startLine), lineCount);
    const endLine = Math.min(Math.max(startLine, c.endLine), lineCount);
    const [decorationId] = model.deltaDecorations(replaces, [
      {
        range: new monaco.Range(startLine, 1, endLine, 1),
        options: { isWholeLine: true, stickiness: 1 },
      },
    ]);
    return { startLine, endLine, decorationId: decorationId! };
  };

  const untrack = (comments: readonly LiveComment[]) => {
    const model = modified.getModel();
    if (model && comments.length > 0) {
      model.deltaDecorations(
        comments.map((c) => c.decorationId),
        [],
      );
    }
  };

  /** Decorations made again from the store, whatever the current ones say:
   *  the first time a file shows, and after a wholesale content swap (which
   *  collapses every decoration onto the last line). */
  const hydrate = (): boolean => {
    const model = modified.getModel();
    if (!model) return false;
    untrack(live.get());
    publish(target.stored.map((c) => ({ ...c, ...track(model, c) })));
    return true;
  };

  /** The store's removals, additions and edits, onto what is live. */
  const reconcile = () => {
    const model = modified.getModel();
    const frozen = isPrScope(target.scope);
    const stored = new Map(target.stored.map((c) => [c.id, c]));
    const current = live.get();
    const gone = current.filter((c) => !stored.has(c.id));
    untrack(gone);
    let changed = gone.length > 0;
    const next = current.flatMap((c) => {
      const fresh = stored.get(c.id);
      if (!fresh) return [];
      stored.delete(c.id);
      const moved = frozen && (fresh.startLine !== c.startLine || fresh.endLine !== c.endLine);
      if (
        !moved &&
        fresh.text === c.text &&
        fresh.sent === c.sent &&
        fresh.author === c.author &&
        fresh.kind === c.kind &&
        fresh.updatedAt === c.updatedAt &&
        fresh.commit === c.commit
      ) {
        return [c];
      }
      changed = true;
      const { decorationId, startLine, endLine } = c;
      const at =
        moved && model ? track(model, fresh, [decorationId]) : { decorationId, startLine, endLine };
      return [{ ...c, ...fresh, ...at }];
    });
    // What reached the store from outside the editor (an agent's draft, a
    // reload after a submit), and what the composer just added.
    if (model) {
      for (const c of stored.values()) {
        next.push({ ...c, ...track(model, c) });
        changed = true;
      }
    }
    if (changed) publish(next);
  };

  const republish = () => {
    const next = projectRanges(live.get(), reader());
    if (!rangesEqual(live.get(), next)) publish(next);
  };

  // A wholesale swap (a file's load) reaches the model as one edit that
  // shoves every decoration onto the last line: anchor again from the store.
  // Typing re-projects, and drops a comment whose whole block it deleted.
  const content = modified.onDidChangeModelContent((e) => {
    const model = modified.getModel();
    if (model && isFullModelReplace(e, model.getValue())) {
      hydrate();
      return;
    }
    // The comments' ranges and the edit's are both in the pre-edit lines.
    const deleted = commentsDeletedByEdit(
      live.get(),
      e.changes.map((ch) => ({
        startLine: ch.range.startLineNumber,
        startColumn: ch.range.startColumn,
        endLine: ch.range.endLineNumber,
        text: ch.text,
      })),
    );
    // Each removal comes back through the store (`show`), which untracks it.
    for (const id of deleted) useCommentsStore.getState().remove(id);
    republish();
  });

  return {
    /** What the widget shows now: hydrate, reconcile, or (not ready) let go
     *  without a snapshot: the decorations are not this content's. */
    show(next: FileTarget): void {
      target = next;
      if (!next.ready) {
        untrack(live.get());
        publish(NO_LIVE);
        hydrated = '';
        return;
      }
      // Keyed by scope too: another diff state anchors from its own comments.
      const key = `${next.filePath}::${next.scope}`;
      if (hydrated === key) reconcile();
      // Marked done only if it ran: the model may not be on the widget yet.
      else if (hydrate()) hydrated = key;
    },

    /** The live ranges, written to the store under `filePath`: typing moved
     *  them since they were read. Not in a PR's view: a decoration clamped to
     *  a shorter file must not overwrite a draft's real anchor. */
    snapshot(filePath: string, scope: string): void {
      if (!modified.getModel() || isPrScope(scope)) return;
      const read = reader();
      const ranges = live.get().flatMap((c) => {
        const r = read(c.decorationId);
        return r ? [{ id: c.id, ...r }] : [];
      });
      if (ranges.length > 0) useCommentsStore.getState().snapshotRanges(filePath, ranges);
    },

    dispose(): void {
      content.dispose();
      untrack(live.get());
      publish(NO_LIVE);
      hydrated = '';
    },
  };
}

export type FileComments = ReturnType<typeof fileComments>;
