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

export interface FocusTargetContext {
  holder: string;
  /** The rendered preview covers the widget: it takes the keyboard instead, as typing would edit unseen. */
  previewing: boolean;
  cover: { readonly current: HTMLElement | null };
}

/**
 * Offers what the pane shows (the widget's modified side, where the cursor is, or the preview over
 * it) to whatever focuses the pane, and what either side has open. The keyboard moves along when a
 * tab step or an open swaps one for the other.
 */
export function focusTargetExtension(): EditorExtension<FocusTargetContext> {
  return {
    attach({ modified, original, diff }, first) {
      let ctx = first;
      const handle: EditorHandle = {
        focus: () => (ctx.previewing ? ctx.cover.current : modified)?.focus(),
        showsWidget: () => showsWidget(modified) || showsWidget(original),
      };
      let withdraw = offer(ctx.holder, handle);
      return {
        update(next) {
          const prev = ctx;
          ctx = next;
          if (next.previewing !== prev.previewing) {
            const left = prev.previewing ? prev.cover.current : diff.getContainerDomNode();
            if (left?.contains(document.activeElement)) handle.focus();
          }
          if (next.holder === prev.holder) return;
          withdraw();
          withdraw = offer(next.holder, handle);
        },
        dispose: () => withdraw(),
      };
    },
  };
}
