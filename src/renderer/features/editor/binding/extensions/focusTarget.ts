import type { Teardown } from '@renderer/platform';
import type { EditorExtension } from '../EditorController';
import { showsWidget } from '../openWidgets';

/** What a group's pane asks of the editor it shows. */
interface EditorHandle {
  focus(): void;
  showsWidget(): boolean;
}

/** Each mounted editor's handle, by its pane's holder id. */
const targets = new Map<string, EditorHandle>();

/** Focus the editor pane `holder` shows; false with none mounted. */
export function focusEditor(holder: string): boolean {
  const target = targets.get(holder);
  target?.focus();
  return target !== undefined;
}

/** Whether the editor pane `holder` shows has something open over its text that Escape closes. */
export const editorShowsWidget = (holder: string): boolean =>
  targets.get(holder)?.showsWidget() ?? false;

function offer(holder: string, handle: EditorHandle): Teardown {
  targets.set(holder, handle);
  return () => {
    if (targets.get(holder) === handle) targets.delete(holder);
  };
}

/** Offers the widget's modified side, where the cursor is, to whatever focuses the pane, and what either side has open. */
export function focusTargetExtension(): EditorExtension<{ holder: string }> {
  return {
    attach({ modified, original }, first) {
      const handle: EditorHandle = {
        focus: () => modified.focus(),
        showsWidget: () => showsWidget(modified) || showsWidget(original),
      };
      let holder = first.holder;
      let withdraw = offer(holder, handle);
      return {
        update(ctx) {
          if (ctx.holder === holder) return;
          withdraw();
          holder = ctx.holder;
          withdraw = offer(holder, handle);
        },
        dispose: () => withdraw(),
      };
    },
  };
}
