import type { IDisposable, editor as monacoEditor } from 'monaco-editor';
import { isReplyDraft } from '@shared/diffComments';
import type { DiffCommentKind } from '@shared/types';
import {
  createSignal,
  type BoundEditor,
  type EditorExtension,
  type PaneSurface,
  type Signal,
} from '@renderer/features/editor';
import { IS_MAC, pressKind } from '@renderer/lib';
import { commentScope } from '../commentScope';
import { useCommentsStore } from '../commentsStore';
import { anchorGroups, createViewzones, type ZoneDeps } from '../overlay/viewzones';
import { commentIdsAtLine } from '../rowShades';
import type { PromptContext } from '../sendComments';
import { assignShades } from '../shadeAssignment';
import type { DiffComment, LineRange, LiveComment, Shade } from '../types';
import { bandDecorations } from './bands';
import { fileComments, NO_LIVE } from './fileComments';

/** The comment being written: on which lines, and over which one (an edit). */
export interface Composer {
  /** Its lines; null while closed. */
  range: LineRange | null;
  /** The gutter drag picking the lines is still under way: the box waits,
   *  so it doesn't take the focus mid-drag. */
  dragging: boolean;
  /** The comment as it was when its edit began (a save can tell whether the
   *  agent changed it meanwhile); null for a fresh one. */
  editing: DiffComment | null;
  /** What the box opens with: the edited comment's text. */
  text: string;
}

const CLOSED: Composer = { range: null, dragging: false, editing: null, text: '' };
const NO_SHADES: ReadonlyMap<string, Shade> = new Map();

/** What a new comment is, as the view it is written in decides. */
export interface NewComment {
  kind: DiffCommentKind;
  /** In a PR's view, the head its lines are in. */
  commit: string | null;
}

/** The comment as stored, without the editor's decoration. */
const storedOf = ({ decorationId: _decorationId, ...stored }: LiveComment): DiffComment => stored;

/**
 * A pane's notes and comments on its Monaco widget, outside React: the
 * decorations that track them (`fileComments`), their row bands, the gutter
 * drag that picks lines for a new one, the composer's state, the hover that
 * ties a row to its bubble, the jump to one asked for from outside, and the
 * view zones under the bubbles (`viewzones`). It reads the comments store
 * itself; the pane's render tells it the file and view (`PaneSurface`).
 * What React draws it reads from the signals here.
 */
export function createCommentsBinding(zoneDeps: ZoneDeps) {
  /** The widget bound now: the overlay reads its geometry. */
  const editor = createSignal<BoundEditor | null>(null);
  /** The file's comments at their live lines. */
  const live: Signal<LiveComment[]> = createSignal(NO_LIVE);
  /** One shade assignment for the bands and the bubbles. */
  const shades = createSignal(NO_SHADES);
  const composer = createSignal(CLOSED);
  /** The comment whose rows or bubble the pointer is on. */
  const hovered = createSignal<string | null>(null);
  const zones = createViewzones(zoneDeps);

  /** What the bound widget offers; null while none is. */
  let bound: {
    add(range: LineRange, text: string, as: NewComment): string | null;
    rangeOf(comment: LiveComment): LineRange | null;
    promptContext(language: string): PromptContext;
  } | null = null;

  const extension: EditorExtension<PaneSurface> = {
    attach(widget, first) {
      const { modified, monaco } = widget;
      let pane = first;
      const files = fileComments(widget, live);
      const selection = modified.createDecorationsCollection();
      const bands = modified.createDecorationsCollection();
      const range = (lines: LineRange) => new monaco.Range(lines.start, 1, lines.end, 1);

      /** Comments are on here: the store holds this pane's task's. */
      const enabled = () => {
        const s = useCommentsStore.getState();
        return !s.disabled && s.taskId === pane.activeTaskId;
      };

      const show = () => {
        const s = useCommentsStore.getState();
        const scope = commentScope(pane.view);
        // Reply drafts belong to their PR thread's card, not to lines.
        const stored = enabled()
          ? (s.byFile[pane.filePath] ?? []).filter((c) => c.viewScope === scope && !isReplyDraft(c))
          : [];
        files.show({
          filePath: pane.filePath,
          scope,
          ready: pane.isFileLoaded && s.isReady,
          stored,
        });
      };

      const paintBands = () =>
        bands.set(
          bandDecorations(live.get(), shades.get(), hovered.get()).map((band) => ({
            range: range(band.lines),
            options: band.options,
          })),
        );

      /** The comment asked for from outside (the comments menu, across
       *  files): shown once it lives on this file, then the ask is cleared. */
      const reveal = () => {
        const target = live.get().find((c) => c.id === pane.revealCommentId);
        const at = target && modified.getModel()?.getDecorationRange(target.decorationId);
        if (!at) return;
        modified.revealRangeInCenter(at, monaco.editor.ScrollType.Smooth);
        modified.setSelection(at);
        modified.focus();
        pane.onClearReveal();
      };

      const showZones = () => {
        const c = composer.get();
        zones.show({
          groups: anchorGroups(live.get()),
          pendingRange: c.dragging ? null : c.range,
          editingId: c.editing?.id ?? null,
        });
      };

      // ── The composer: its lines tinted, and brought into view ──
      let frame: number | null = null;
      const paintComposer = () => {
        const c = composer.get();
        selection.set(
          c.range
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
        // way to scroll to it. A frame later, once its zone exists.
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (c.dragging || !c.range || c.editing) return;
        const line = c.range.start;
        frame = requestAnimationFrame(() => {
          frame = null;
          modified.revealLineInCenter(line, monaco.editor.ScrollType.Smooth);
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
      const page = typeof window === 'undefined' ? null : window;
      page?.addEventListener('mousemove', onMove);
      page?.addEventListener('mouseup', onUp);

      const subscriptions: Array<() => void> = [
        useCommentsStore.subscribe(show),
        live.subscribe(() => {
          shades.set(assignShades(live.get()));
          paintBands();
          reveal();
        }),
        hovered.subscribe(paintBands),
        composer.subscribe(paintComposer),
        () => page?.removeEventListener('mousemove', onMove),
        () => page?.removeEventListener('mouseup', onUp),
      ];
      const listeners: IDisposable[] = [
        modified.onMouseDown((e) => {
          // Only the primary button picks lines: a right-click (a Mac's
          // Control-click) opens the context menu, whose Add comment / Add
          // note open the composer.
          if (!enabled() || pressKind(e.event.browserEvent, IS_MAC) !== 'primary') return;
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

      bound = {
        add(lines, text, as) {
          if (!enabled() || !modified.getModel()) return null;
          // Its decoration comes with the store's change (`show`).
          const created = useCommentsStore.getState().addComment({
            filePath: pane.filePath,
            startLine: lines.start,
            endLine: lines.end,
            text,
            viewScope: commentScope(pane.view),
            kind: as.kind,
            commit: as.commit,
          });
          return created?.id ?? null;
        },
        rangeOf(comment) {
          const at = modified.getModel()?.getDecorationRange(comment.decorationId);
          return at ? { start: at.startLineNumber, end: at.endLineNumber } : null;
        },
        promptContext(language) {
          const model = modified.getModel();
          return {
            currentFilePath: pane.filePath,
            currentScope: commentScope(pane.view),
            currentFile: model
              ? {
                  language,
                  codeForId: (c) => {
                    const at = live.get().find((l) => l.id === c.id) ?? c;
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

      // Another widget: the composer of the one before goes.
      composer.set(CLOSED);
      zones.attach(modified);
      editor.set(widget);
      show();
      reveal();
      showZones();

      return {
        update(next, prev) {
          pane = next;
          // The file leaves: its ranges, as typing moved them, go to the store.
          if (prev.filePath !== next.filePath) {
            files.snapshot(prev.filePath, commentScope(prev.view));
          }
          // A fresh load is on screen: the previous file's composer goes.
          if (prev.loadId !== next.loadId && next.loadId !== 0) composer.set(CLOSED);
          show();
          reveal();
          showZones();
        },
        dispose() {
          bound = null;
          files.snapshot(pane.filePath, commentScope(pane.view));
          for (const stop of subscriptions) stop();
          for (const listener of listeners) listener.dispose();
          if (frame !== null) cancelAnimationFrame(frame);
          zones.detach();
          files.dispose();
          selection.clear();
          bands.clear();
          shades.set(NO_SHADES);
          hovered.set(null);
          editor.set(null);
        },
      };
    },
  };

  return {
    extension,
    editor,
    live,
    shades,
    composer,
    hovered,
    zones,

    /** Open the composer on `lines` (the context menu's Add comment / note). */
    compose(lines: LineRange): void {
      composer.set({ ...composer.get(), range: lines });
    },

    /** Open the composer over an existing comment (a double-click on it). */
    beginEdit(comment: LiveComment): void {
      const range = bound?.rangeOf(comment);
      if (!range) return;
      composer.set({ range, dragging: false, editing: storedOf(comment), text: comment.text });
    },

    /** Save what the composer holds: the edit, or a new comment as `as`.
     *  Returns the new one's id when it added one. */
    submit(text: string, as: NewComment): string | null {
      const c = composer.get();
      let added: string | null = null;
      if (c.editing) useCommentsStore.getState().updateText(c.editing.id, text, c.editing);
      else if (c.range && !c.dragging) added = bound?.add(c.range, text, as) ?? null;
      composer.set(CLOSED);
      return added;
    },

    cancel(): void {
      composer.set(CLOSED);
    },

    /** Where one comment's prompt reads the open file from: its live lines
     *  and code. */
    promptContext(language: string): PromptContext | undefined {
      return bound?.promptContext(language);
    },
  };
}

export type CommentsBinding = ReturnType<typeof createCommentsBinding>;
