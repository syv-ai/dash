import { os, pressKind } from '@renderer/lib';
import type { EditorExtension } from '../EditorController';

/** Where a right-click landed: which side of the diff, and on what line. */
export interface ContextClick {
  side: 'original' | 'modified';
  line: number | null;
}

export interface ContextClickExtension extends EditorExtension<unknown> {
  /** The latest right-click, once: the context menu reads it as it opens. */
  take(): ContextClick | null;
}

/**
 * Remembers which side and line the latest right-click hit (Monaco's
 * mousedown fires before the DOM contextmenu event that opens the menu).
 */
export function contextClickExtension(): ContextClickExtension {
  let last: ContextClick | null = null;
  return {
    take() {
      const click = last;
      last = null;
      return click;
    },
    attach({ original, modified }) {
      const subs = (['original', 'modified'] as const).map((side) =>
        (side === 'original' ? original : modified).onMouseDown((e) => {
          if (pressKind(e.event.browserEvent, os === 'darwin') === 'context') {
            last = { side, line: e.target.position?.lineNumber ?? null };
          }
        }),
      );
      return {
        dispose() {
          for (const sub of subs) sub.dispose();
          last = null;
        },
      };
    },
  };
}
