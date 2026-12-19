import { CursorBlink } from '@renderer/lib';
import { clock } from '@renderer/platform';
import type { EditorExtension } from '../EditorController';

/** Each side's cursor blinks only for a while after focus or a move the person made (`CursorBlink`), then holds still. */
export function cursorBlinkExtension(
  after: (ms: number, fn: () => void) => () => void = (ms, fn) => clock.after(ms, fn),
): EditorExtension<unknown> {
  return {
    attach({ original, modified }) {
      const parts = [original, modified].map((side) => {
        side.updateOptions({ cursorBlinking: 'solid' });
        const blink = new CursorBlink(
          (on) => side.updateOptions({ cursorBlinking: on ? 'blink' : 'solid' }),
          after,
        );
        const subs = [
          side.onDidFocusEditorText(() => blink.wake()),
          side.onDidChangeCursorPosition((e) => {
            if (e.source !== 'api') blink.wake();
          }),
        ];
        return { blink, subs };
      });
      return {
        dispose() {
          for (const { blink, subs } of parts) {
            blink.dispose();
            for (const sub of subs) sub.dispose();
          }
        },
      };
    },
  };
}
