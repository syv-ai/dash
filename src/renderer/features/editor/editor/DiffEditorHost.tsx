import { useCallback } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import { useLatest } from '@renderer/ui/hooks';
import { applyTheme, type EditorTheme } from '../binding/extensions/appearance';
import { monaco } from '../monaco-workers';

type Monaco = typeof import('monaco-editor');

interface Props {
  /** The widget's options as it is made; later ones reach it through the
   *  pane's binding (`appearanceExtension`). */
  options: monacoEditor.IDiffEditorConstructionOptions;
  /** Defined before the widget exists, so its first paint matches. */
  theme: EditorTheme;
  /** The widget exists, with no models yet (the pane's binding gives it
   *  them); null as it goes. The same function for the host's life. */
  onMount(editor: monacoEditor.IStandaloneDiffEditor | null, monaco?: Monaco): void;
}

/**
 * A bare Monaco diff widget. Unlike @monaco-editor/react's, it never creates,
 * fills or disposes models: the pane sets them from `models.ts`, which shares
 * one model per working file across tabs and groups. Made and disposed with
 * its element (a ref callback), so the pane, whose layout effect runs after
 * its children's refs, can give the widget its models in the same commit.
 */
export function DiffEditorHost({ options, theme, onMount }: Props) {
  // Read once, as the widget is made; later ones reach it through the binding.
  const made = useLatest({ options, theme });
  const host = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      applyTheme(monaco, made.current.theme);
      const ed = monaco.editor.createDiffEditor(el, {
        automaticLayout: true,
        ...made.current.options,
      });
      onMount(ed, monaco);
      return () => {
        onMount(null);
        // Detach before disposing: the models outlive the widget (models.ts
        // disposes them later, if nothing else holds them).
        ed.setModel(null);
        ed.dispose();
      };
    },
    [made, onMount],
  );
  return <div ref={host} className="h-full w-full" />;
}
