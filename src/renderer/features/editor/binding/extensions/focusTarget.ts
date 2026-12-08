import type { Teardown } from '@renderer/platform';
import type { EditorExtension } from '../EditorController';

/** Each mounted editor's way to take the keyboard, by its pane's holder id. */
const targets = new Map<string, () => void>();

/** Focus the editor pane `holder` shows; false with none mounted. */
export function focusEditor(holder: string): boolean {
  const target = targets.get(holder);
  target?.();
  return target !== undefined;
}

function offer(holder: string, focus: () => void): Teardown {
  targets.set(holder, focus);
  return () => {
    if (targets.get(holder) === focus) targets.delete(holder);
  };
}

/** Offers the widget's modified side, where the cursor is, to whatever focuses the pane. */
export function focusTargetExtension(): EditorExtension<{ holder: string }> {
  return {
    attach({ modified }, first) {
      const focus = () => modified.focus();
      let holder = first.holder;
      let withdraw = offer(holder, focus);
      return {
        update(ctx) {
          if (ctx.holder === holder) return;
          withdraw();
          holder = ctx.holder;
          withdraw = offer(holder, focus);
        },
        dispose: () => withdraw(),
      };
    },
  };
}
