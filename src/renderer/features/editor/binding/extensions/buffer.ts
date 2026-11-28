import type { EditorExtension } from '../EditorController';
import { createSignal, type Signal } from '../signal';

export interface BufferExtension extends EditorExtension<unknown> {
  /** The modified side's text as it is now: what a rendered preview shows. */
  text: Signal<string>;
}

/** Mirrors the buffer on screen, through edits and model swaps (which may
 *  bring edits made in another group). */
export function bufferExtension(): BufferExtension {
  const text = createSignal('');
  return {
    text,
    attach({ modified }) {
      const read = () => text.set(modified.getValue());
      read();
      const subs = [modified.onDidChangeModelContent(read), modified.onDidChangeModel(read)];
      return {
        dispose() {
          for (const sub of subs) sub.dispose();
        },
      };
    },
  };
}

export interface SaveContext {
  /** ⌘S in this pane's editor. */
  onSave(): void;
}

/** ⌘S saves. An action, not addCommand: a command binds for every editor on
 *  the page (the last one registered wins), an action only for its own. */
export function saveActionExtension(): EditorExtension<SaveContext> {
  return {
    attach({ modified, monaco }, first) {
      let ctx = first;
      const action = modified.addAction({
        id: 'dash.save',
        label: 'Save',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
        run: () => ctx.onSave(),
      });
      return {
        update(next) {
          ctx = next;
        },
        dispose: () => action.dispose(),
      };
    },
  };
}
