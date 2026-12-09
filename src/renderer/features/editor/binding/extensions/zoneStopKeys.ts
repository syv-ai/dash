import type { IKeyboardEvent } from 'monaco-editor';
import { reducedMotion } from '@renderer/lib';
import type { EditorExtension } from '../EditorController';
import { showsWidget } from '../openWidgets';
import { stepFromStop, stopFromLine, stopsIn, type Lines } from '../zoneStops';

/** Room kept between a bubble scrolled into view and the editor's edge. */
const REVEAL_MARGIN_PX = 16;
/** The surface a stop rings (`zone-stop-host` in index.css): what is scrolled into view. */
const HOST = '.zone-stop-host';

const plain = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) =>
  !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;

/**
 * The arrows over the bubbles drawn between code lines (`zoneStop` marks
 * each one's control in the overlay, in `area`): ↓ on the line right above
 * one, or ↑ on the line right below, puts focus on it instead of the next
 * line; on a bubble ↓ ↑ go to the next bubble of its stack, else back to the
 * code, and Escape goes back to the code. Only a plain arrow from a cursor
 * with nothing selected, and nothing of Monaco's open over the text, stops:
 * ⇧ selects through, and suggest keeps its own ↓ ↑.
 */
export function zoneStopKeys(): EditorExtension<{ area: HTMLElement | null }> {
  return {
    attach({ modified, monaco }, first) {
      let area: HTMLElement | null = null;

      const lines = (): Lines => {
        const count = modified.getModel()?.getLineCount() ?? 0;
        return {
          count,
          // A folded line is drawn at its fold's: no lower than the line before it.
          visible: (line) =>
            line <= 1 ||
            line > count ||
            modified.getTopForLineNumber(line) > modified.getTopForLineNumber(line - 1),
        };
      };

      const enter = (el: HTMLElement) => {
        // The editor scrolls itself; a native scroll to the focused control
        // would shift the overlay off the zones it tracks.
        el.focus({ preventScroll: true });
        reveal(el.closest<HTMLElement>(HOST) ?? el);
      };

      const scrollType = () =>
        reducedMotion() ? monaco.editor.ScrollType.Immediate : monaco.editor.ScrollType.Smooth;

      const reveal = (el: HTMLElement) => {
        const view = modified.getDomNode()?.getBoundingClientRect();
        if (!view) return;
        const box = el.getBoundingClientRect();
        const above = box.top - REVEAL_MARGIN_PX - view.top;
        const below = box.bottom + REVEAL_MARGIN_PX - view.bottom;
        const by = above < 0 ? above : below > 0 ? Math.min(below, above) : 0;
        if (by === 0) return;
        modified.setScrollTop(modified.getScrollTop() + by, scrollType());
      };

      /** Keys back in the code on `line`: Monaco's own step where the cursor
       *  is on the bubble's other side, so it keeps the column it moves on. */
      const toLine = (line: number, how: 'stay' | 'step' | 'place', dir: 1 | -1) => {
        modified.focus();
        if (how === 'step') {
          modified.trigger('keyboard', dir === 1 ? 'cursorDown' : 'cursorUp', null);
          return;
        }
        if (how === 'place')
          modified.setPosition({ lineNumber: line, column: modified.getPosition()?.column ?? 1 });
        modified.revealLine(line, scrollType());
      };

      /** An arrow on the cursor's line: onto the bubble that way, if one is right there. */
      const fromCode = (e: IKeyboardEvent) => {
        const dir =
          e.keyCode === monaco.KeyCode.DownArrow
            ? 1
            : e.keyCode === monaco.KeyCode.UpArrow
              ? -1
              : 0;
        if (dir === 0 || !plain(e) || !area || showsWidget(modified)) return;
        const selections = modified.getSelections() ?? [];
        const at = modified.getPosition();
        if (selections.length !== 1 || !selections[0]!.isEmpty() || !at) return;
        // A wrapped line moves within itself first.
        const edge = dir === 1 ? modified.getModel()!.getLineMaxColumn(at.lineNumber) : 1;
        if (
          modified.getTopForPosition(at.lineNumber, at.column) !==
          modified.getTopForPosition(at.lineNumber, edge)
        )
          return;
        const stops = stopsIn(area);
        const index = stopFromLine(stops, at.lineNumber, dir, lines());
        if (index < 0) return;
        e.preventDefault();
        e.stopPropagation();
        enter(stops[index]!.el);
      };

      /** A key on a bubble's stop. */
      const onStop = (e: KeyboardEvent) => {
        if (!area || !(e.target instanceof HTMLElement) || !plain(e)) return;
        const stops = stopsIn(area);
        const index = stops.findIndex((s) => s.el === e.target);
        if (index < 0) return;
        if (e.key === 'Escape') {
          modified.focus();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          const cursor = modified.getPosition();
          const step = stepFromStop(stops, index, dir, cursor?.lineNumber ?? 0, lines());
          if (step?.to === 'stop') enter(stops[step.index]!.el);
          else if (step) toLine(step.line, step.how, dir);
        } else {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
      };

      const listen = (next: HTMLElement | null) => {
        area?.removeEventListener('keydown', onStop);
        area = next;
        area?.addEventListener('keydown', onStop);
      };
      listen(first.area);
      const keys = modified.onKeyDown(fromCode);

      return {
        update(ctx) {
          if (ctx.area !== area) listen(ctx.area);
        },
        dispose() {
          keys.dispose();
          listen(null);
        },
      };
    },
  };
}
