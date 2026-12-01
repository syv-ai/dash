import type { IDisposable } from 'monaco-editor';
import type { LineRange } from '@shared/lineRange';
import type { EditorExtension } from '../EditorController';

export interface ShownLinesContext {
  /** The lines `dashctl show` asked for, and the show they came with. */
  shown: { lines: LineRange; nonce: number } | null;
  /** The file is loaded and on screen. */
  ready: boolean;
}

/**
 * Lines `dashctl show` points at: scrolled to the centre, the cursor at their
 * start, and a calm whole-line wash on the selection token (`.monaco-shown-line`).
 * Applied once per show, without taking keyboard focus (the person may be
 * typing elsewhere). The wash stays until the person clicks or types in the
 * editor, edits the file, or it shows another one.
 */
export function shownLinesExtension(): EditorExtension<ShownLinesContext> {
  // The show last applied, for the pane's life: a replaced widget does not
  // point at its lines again.
  let applied: number | null = null;

  return {
    attach({ modified, monaco }, first) {
      let clear: (() => void) | null = null;

      const apply = ({ shown, ready }: ShownLinesContext) => {
        if (!shown || !ready || applied === shown.nonce) return;
        applied = shown.nonce;
        clear?.();
        const { lines } = shown;
        const decorations = modified.createDecorationsCollection([
          {
            range: new monaco.Range(lines.start, 1, lines.end, 1),
            options: {
              isWholeLine: true,
              className: 'monaco-shown-line',
              marginClassName: 'monaco-shown-line-margin',
            },
          },
        ]);
        modified.setPosition({ lineNumber: lines.start, column: 1 });
        modified.revealLinesInCenter(lines.start, lines.end, monaco.editor.ScrollType.Smooth);
        const subs: IDisposable[] = [];
        const mine = () => {
          decorations.clear();
          for (const s of subs) s.dispose();
          if (clear === mine) clear = null;
        };
        subs.push(
          modified.onDidChangeCursorPosition((e) => {
            if (e.source === 'mouse' || e.source === 'keyboard') mine();
          }),
          modified.onDidChangeModelContent(mine),
          modified.onDidChangeModel(mine),
        );
        clear = mine;
      };

      apply(first);
      return { update: apply, dispose: () => clear?.() };
    },
  };
}
