import type { IDisposable } from 'monaco-editor';
import { isFileComment, isReplyDraft, sortLine } from '@shared/diffComments';
import type { DiffComment, DiffCommentKind, FileComment, LineComment } from '@shared/diffComments';
import {
  createSignal,
  selectionLines,
  type ComposeTarget,
  type EditorExtension,
  type Page,
  type PaneSurface,
  type Signal,
} from '@renderer/features/editor';
import { nextStop } from '@renderer/features/files';
import { os, pressKind } from '@renderer/lib';
import { commentScope, WORKING_SCOPE } from '../commentScope';
import { useCommentsStore } from '../commentsStore';
import { createViewzones, zoneGroups } from '../overlay/viewzones';
import { noteHere } from '../noteHere';
import { scopeNotes, takeMenuAsk } from '../notesOnScreen';
import { commentIdsAtLine } from '../rowShades';
import type { PromptContext } from '../sendComments';
import { assignShades } from '../shadeAssignment';
import type { Shade } from '../types';
import { bandDecorations } from './bands';
import { NO_LIVE, trackRanges, type RangeTracker } from './rangeTracker';
import type { LineRange } from '@shared/lineRange';

/** The comment being written: on which lines (or the whole file), and over which one (an edit). */
export interface Composer {
  /** Null while closed. */
  range: ComposeTarget | null;
  /** The gutter drag picking the lines is still under way: the box waits,
   *  so it doesn't take the focus mid-drag. */
  dragging: boolean;
  /** The comment as it was when its edit began (a save can tell whether the
   *  agent changed it meanwhile); null for a fresh one. */
  editing: DiffComment | null;
  /** What the box opens with: the edited comment's text. */
  text: string;
}

/** Note on this file can be written: comments on (`enabled`), the file's
 *  code on screen and not under its rendered preview. The one rule for the
 *  header's button, which reads it off the render, and the command, which
 *  reads it off the pane the binding was last told of. */
export const canNoteOnFile = (
  pane: Pick<PaneSurface, 'editor' | 'isFileLoaded' | 'previewing'>,
  enabled: boolean,
): boolean => enabled && pane.editor !== null && pane.isFileLoaded && !pane.previewing;

const CLOSED: Composer = { range: null, dragging: false, editing: null, text: '' };
const NO_SHADES: ReadonlyMap<string, Shade> = new Map();
/** No comments on the whole file: one array, so a file with none publishes nothing new. */
const NO_FILE_NOTES: FileComment[] = [];

/** What a new comment is, as the view it is written in decides. */
export interface NewComment {
  kind: DiffCommentKind;
  /** In a PR's view, the head its lines are in. */
  commit: string | null;
}

/**
 * A pane's notes and comments on its Monaco widget, outside React: their live lines (the
 * model's `rangeTracker`; the pane only draws them), row bands, the gutter drag, the
 * composer, the hover, the jump asked for from outside, and the view zones (`viewzones`).
 * React draws what the signals here say.
 */
export function createCommentsBinding(page: Page) {
  /** The file's comments at their live lines. */
  const live: Signal<LineComment[]> = createSignal(NO_LIVE);
  /** The file's comments on the file as a whole: the store's rows, as no
   *  edit moves them. */
  const fileNotes: Signal<FileComment[]> = createSignal(NO_FILE_NOTES);
  /** One shade assignment for the bands and the bubbles. */
  const shades = createSignal(NO_SHADES);
  const composer = createSignal(CLOSED);
  /** The comment whose rows or bubble the pointer is on. */
  const hovered = createSignal<string | null>(null);
  /** The comment whose menu ⌘. opened at its lines. */
  const menu = createSignal<string | null>(null);
  const zones = createViewzones(page);
  /** Puts the keys in the open draft's field; the overlay drawing it gives it. */
  let focusDraft: (() => void) | null = null;

  /** What the bound widget offers; null while none is. */
  let bound: {
    add(target: ComposeTarget, text: string, as: NewComment): string | null;
    targetOf(comment: DiffComment): ComposeTarget | null;
    promptContext(language: string): PromptContext;
    here(): (() => void) | undefined;
    onFile(): (() => void) | undefined;
    step(dir: 1 | -1): (() => void) | undefined;
    focus(): void;
  } | null = null;

  const extension: EditorExtension<PaneSurface> = {
    attach(widget, first) {
      const { modified, monaco } = widget;
      let pane = first;
      const selection = modified.createDecorationsCollection();
      const bands = modified.createDecorationsCollection();
      const range = (lines: LineRange) => new monaco.Range(lines.start, 1, lines.end, 1);

      /** Comments are on here: the store shows this pane's task's. */
      const enabled = () => {
        const s = useCommentsStore.getState();
        return !s.disabled && s.taskId === pane.activeTaskId;
      };

      /** The comments of the file on screen, as its model tracks them. */
      let tracking: { model: object; key: string; tracker: RangeTracker; stop(): void } | null =
        null;
      /** Follow the model the widget shows now, for the pane's file and view;
       *  nothing while its load is not on screen (the model is another
       *  content's) or outside a task. */
      const track = () => {
        const model = pane.isFileLoaded && pane.activeTaskId ? modified.getModel() : null;
        const scope = commentScope(pane.view);
        const key = `${pane.activeTaskId}\0${pane.filePath}\0${scope}`;
        if (model === (tracking?.model ?? null) && (!model || key === tracking?.key)) return;
        tracking?.stop();
        tracking?.tracker.release();
        tracking = null;
        if (model && pane.activeTaskId) {
          const tracker = trackRanges(model, {
            taskId: pane.activeTaskId,
            filePath: pane.filePath,
            scope,
          });
          const stop = tracker.live.subscribe(() => live.set(tracker.live.get()));
          tracking = { model, key, tracker, stop };
        }
        live.set(tracking?.tracker.live.get() ?? NO_LIVE);
        readFileNotes();
      };

      /** The store's comments on the pane's file as a whole, in its view;
       *  none while its load is not on screen. */
      const readFileNotes = () => {
        const taskId = pane.isFileLoaded ? pane.activeTaskId : null;
        const rows = taskId ? useCommentsStore.getState().byTask[taskId]?.[pane.filePath] : null;
        const scope = commentScope(pane.view);
        const next = (rows ?? []).filter(
          (c): c is FileComment => c.viewScope === scope && isFileComment(c) && !isReplyDraft(c),
        );
        const was = fileNotes.get();
        if (next.length === was.length && next.every((c, i) => c === was[i])) return;
        fileNotes.set(next.length > 0 ? next : NO_FILE_NOTES);
      };

      /** Bring a composer's or a note's place into view: its lines, or the
       *  top of the file, where a note on the whole file sits. */
      const revealTarget = (target: ComposeTarget) => {
        if (target === 'file') modified.setScrollTop(0, monaco.editor.ScrollType.Smooth);
        else modified.revealLineInCenter(target.start, monaco.editor.ScrollType.Smooth);
      };
      /** The keys on line 1, nothing selected: the code under a note on the whole file. */
      const toFileTop = () => {
        modified.setScrollTop(0, monaco.editor.ScrollType.Smooth);
        modified.setPosition({ lineNumber: 1, column: 1 });
        modified.focus();
      };

      const paintBands = () =>
        bands.set(
          bandDecorations(live.get(), shades.get(), hovered.get()).map((band) => ({
            range: range(band.lines),
            options: band.options,
          })),
        );

      /** The comment asked for from outside (the comments menu, across
       *  files): shown once it lives on this file, then the ask is cleared;
       *  one Go to… picked opens its menu too. */
      const reveal = () => {
        const id = pane.revealCommentId;
        const target =
          live.get().find((c) => c.id === id) ?? fileNotes.get().find((c) => c.id === id);
        if (!target || !modified.getModel()) return;
        if (isFileComment(target)) toFileTop();
        else {
          const at = new monaco.Range(target.startLine, 1, target.endLine, 1);
          modified.revealRangeInCenter(at, monaco.editor.ScrollType.Smooth);
          modified.setSelection(at);
          modified.focus();
        }
        if (takeMenuAsk(target.id)) menu.set(target.id);
        pane.onClearReveal();
      };

      const showZones = () => {
        const c = composer.get();
        zones.show({
          groups: zoneGroups(fileNotes.get(), live.get()),
          pendingRange: c.dragging ? null : c.range,
          editingId: c.editing?.id ?? null,
          anchored: commentScope(pane.view) !== WORKING_SCOPE,
        });
      };

      // ── The composer: its lines tinted, and brought into view ──
      let frame: number | null = null;
      const paintComposer = () => {
        const c = composer.get();
        selection.set(
          c.range && c.range !== 'file'
            ? [
                {
                  range: range(c.range),
                  options: {
                    isWholeLine: true,
                    className: 'monaco-select-line',
                    // The line numbers tinted too: unlike a text selection.
                    marginClassName: 'monaco-select-line-margin',
                  },
                },
              ]
            : [],
        );
        // A fresh draft's line goes to the centre, so there is room above it
        // for the box: on a file's last lines it would be cut off with no
        // way to scroll to it; one on the whole file shows at the top. A
        // frame later, once its zone exists.
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (c.dragging || !c.range || c.editing) return;
        const target = c.range;
        frame = requestAnimationFrame(() => {
          frame = null;
          revealTarget(target);
        });
      };

      // ── The gutter drag: press on a line number, drag to the last line ──
      let dragFrom: number | null = null;
      const { GUTTER_LINE_NUMBERS, GUTTER_LINE_DECORATIONS, GUTTER_GLYPH_MARGIN } =
        monaco.editor.MouseTargetType;
      const onMove = (e: MouseEvent) => {
        if (dragFrom === null) return;
        const line = modified.getTargetAtClientPoint(e.clientX, e.clientY)?.position?.lineNumber;
        if (!line) return;
        composer.set({
          ...composer.get(),
          range: { start: Math.min(dragFrom, line), end: Math.max(dragFrom, line) },
        });
      };
      const onUp = () => {
        if (dragFrom !== null) composer.set({ ...composer.get(), dragging: false });
        dragFrom = null;
      };

      const subscriptions: Array<() => void> = [
        live.subscribe(() => {
          shades.set(assignShades(live.get()));
          paintBands();
          reveal();
        }),
        fileNotes.subscribe(reveal),
        useCommentsStore.subscribe(readFileNotes),
        hovered.subscribe(paintBands),
        composer.subscribe(paintComposer),
        page.onPointer('mousemove', onMove),
        page.onPointer('mouseup', onUp),
      ];
      const listeners: IDisposable[] = [
        modified.onMouseDown((e) => {
          // Only the primary button picks lines: a right-click (a Mac's
          // Control-click) opens the context menu, whose Add comment / Add
          // note open the composer.
          if (!enabled() || pressKind(e.event.browserEvent, os === 'darwin') !== 'primary') return;
          const { type, position } = e.target;
          if (
            type !== GUTTER_LINE_NUMBERS &&
            type !== GUTTER_LINE_DECORATIONS &&
            type !== GUTTER_GLYPH_MARGIN
          ) {
            return;
          }
          const line = position?.lineNumber;
          if (!line) return;
          dragFrom = line;
          composer.set({ ...composer.get(), range: { start: line, end: line }, dragging: true });
        }),
        // A row lights its comment only when exactly one claims the line, and
        // clears it otherwise: one owner's highlight must not bleed onto an
        // overlap row. (A bubble's own hover is never ambiguous.)
        modified.onMouseMove((e) => {
          const line = e.target?.position?.lineNumber;
          if (!line) return;
          const ids = commentIdsAtLine(live.get(), line);
          hovered.set(ids.length === 1 ? ids[0]! : null);
        }),
        modified.onMouseLeave(() => hovered.set(null)),
      ];

      /** A draft open keeps what is typed in it: the keys go back there.
       *  Whether one was open. */
      const refocusDraft = (): boolean => {
        const open = composer.get();
        if (!open.range || open.dragging) return false;
        revealTarget(open.range);
        focusDraft?.();
        return true;
      };

      bound = {
        add(target, text, as) {
          if (!enabled() || !modified.getModel()) return null;
          const fields = {
            filePath: pane.filePath,
            text,
            viewScope: commentScope(pane.view),
            kind: as.kind,
          };
          const store = useCommentsStore.getState();
          // On no lines, so on no head: Submit never holds it back.
          const created =
            target === 'file'
              ? store.addComment({ ...fields, startLine: null, endLine: null, commit: null })
              : // Its live lines come with the store's change (the model's tracker).
                store.addComment({
                  ...fields,
                  startLine: target.start,
                  endLine: target.end,
                  commit: as.commit,
                  // On unsaved text its lines are the buffer's: they are the
                  // file's once it is saved, or the edits given up.
                  unsavedIn: tracking?.tracker.unsavedBuffer(),
                });
          return created?.id ?? null;
        },
        targetOf(comment) {
          if (!modified.getModel()) return null;
          if (isFileComment(comment)) {
            return fileNotes.get().some((c) => c.id === comment.id) ? 'file' : null;
          }
          const at = live.get().find((c) => c.id === comment.id);
          return at ? { start: at.startLine, end: at.endLine } : null;
        },
        here() {
          if (!enabled() || !modified.getModel()) return undefined;
          return () => {
            if (refocusDraft()) return;
            const sel = modified.getSelection();
            if (!sel) return;
            const what = noteHere(live.get(), selectionLines(sel));
            if (what.act === 'menu') menu.set(what.comment.id);
            else composer.set({ ...CLOSED, range: what.lines });
          };
        },
        onFile() {
          if (!canNoteOnFile(pane, enabled())) return undefined;
          return () => {
            if (!refocusDraft()) composer.set({ ...CLOSED, range: 'file' });
          };
        },
        step(dir) {
          if (!enabled() || !modified.getModel()) return undefined;
          const scope = commentScope(pane.view);
          // This file's at their live lines; the others' as stored.
          const here = new Map(live.get().map((c) => [c.id, c.startLine]));
          const stops = scopeNotes(
            useCommentsStore.getState().byFile,
            scope,
            (c) => here.get(c.id) ?? sortLine(c),
          );
          if (stops.length === 0) return undefined;
          return () => {
            const line = modified.getPosition()?.lineNumber ?? 0;
            const stop = nextStop(stops, { path: pane.filePath, line }, dir)!;
            if (stop.path !== pane.filePath) {
              pane.onNavigateToComment(scope, stop.path, stop.id);
              return;
            }
            if (isFileComment(stop.note)) {
              toFileTop();
              return;
            }
            const at = new monaco.Range(stop.line, 1, stop.line, 1);
            modified.revealRangeInCenter(at, monaco.editor.ScrollType.Smooth);
            modified.setSelection(at);
            modified.focus();
          };
        },
        focus: () => modified.focus(),
        promptContext(language) {
          const model = modified.getModel();
          return {
            currentFilePath: pane.filePath,
            currentScope: commentScope(pane.view),
            currentFile: model
              ? {
                  language,
                  codeForId: (c) => {
                    const at: { startLine: number; endLine: number } =
                      live.get().find((l) => l.id === c.id) ?? c;
                    return model.getValueInRange(
                      new monaco.Range(
                        at.startLine,
                        1,
                        at.endLine,
                        model.getLineMaxColumn(at.endLine),
                      ),
                    );
                  },
                }
              : undefined,
          };
        },
      };

      const dispose = () => {
        bound = null;
        for (const stop of subscriptions) stop();
        for (const listener of listeners) listener.dispose();
        if (frame !== null) cancelAnimationFrame(frame);
        tracking?.stop();
        tracking?.tracker.release();
        tracking = null;
        zones.detach();
        selection.clear();
        bands.clear();
        live.set(NO_LIVE);
        fileNotes.set(NO_FILE_NOTES);
        shades.set(NO_SHADES);
        hovered.set(null);
        menu.set(null);
      };

      // Another widget: the composer of the one before goes.
      composer.set(CLOSED);
      try {
        zones.attach(modified);
        track();
        reveal();
        showZones();
      } catch (err) {
        // Nothing is returned to dispose: the model's tracker, held from
        // `track` on, would outlive the pane.
        dispose();
        throw err;
      }

      return {
        update(next, prev) {
          pane = next;
          const c = composer.get();
          // The composer is on a file in a view: it goes with either. A
          // fresh load of the same file (an agent wrote it) keeps what is
          // being typed, unless its lines are no longer there.
          const elsewhere =
            prev.filePath !== next.filePath || commentScope(prev.view) !== commentScope(next.view);
          const lineCount = modified.getModel()?.getLineCount() ?? 0;
          const cutOff =
            prev.loadId !== next.loadId &&
            next.loadId !== 0 &&
            !!c.range &&
            c.range !== 'file' &&
            c.range.end > lineCount;
          if (elsewhere || cutOff) composer.set(CLOSED);
          if (elsewhere) menu.set(null);
          track();
          readFileNotes();
          reveal();
          showZones();
        },
        dispose,
      };
    },
  };

  return {
    extension,
    live,
    fileNotes,
    shades,
    composer,
    hovered,
    menu,
    zones,

    /** ⌘. at the cursor: the composer on its lines, or the menu of the note there; absent while comments are off. */
    noteHere(): (() => void) | undefined {
      return bound?.here();
    },

    /** The composer on the whole file (or the keys back in a draft already open); absent while comments are off or the code isn't shown. */
    noteOnFile(): (() => void) | undefined {
      return bound?.onFile();
    },

    /** The next (1) or previous (-1) note or comment of the view, from the cursor, across files; absent with none. */
    noteStep(dir: 1 | -1): (() => void) | undefined {
      return bound?.step(dir);
    },

    /** How to put the keys in the open draft's field, from what draws it; returns its release. */
    focusDraftWith(focus: () => void): () => void {
      focusDraft = focus;
      return () => {
        if (focusDraft === focus) focusDraft = null;
      };
    },

    /** Keys back in the code, at its cursor as it was. */
    focusEditor(): void {
      bound?.focus();
    },

    /** Open the composer on `target` (the context menu's Add comment / note). */
    compose(target: ComposeTarget): void {
      composer.set({ ...composer.get(), range: target });
    },

    /** Open the composer over an existing comment (its Edit action). */
    beginEdit(comment: DiffComment): void {
      const range = bound?.targetOf(comment);
      if (!range) return;
      composer.set({ range, dragging: false, editing: comment, text: comment.text });
    },

    /** Save what the composer holds: the edit, or a new comment as `as`.
     *  Returns the new one's id when it added one. */
    submit(text: string, as: NewComment): string | null {
      const c = composer.get();
      let added: string | null = null;
      if (c.editing) useCommentsStore.getState().updateText(c.editing.id, text, c.editing);
      else if (c.range && !c.dragging) added = bound?.add(c.range, text, as) ?? null;
      composer.set(CLOSED);
      // The composer had the keys: they go back where it was opened.
      bound?.focus();
      return added;
    },

    cancel(): void {
      composer.set(CLOSED);
      bound?.focus();
    },

    /** Where one comment's prompt reads the open file from: its live lines
     *  and code. */
    promptContext(language: string): PromptContext | undefined {
      return bound?.promptContext(language);
    },
  };
}

export type CommentsBinding = ReturnType<typeof createCommentsBinding>;
