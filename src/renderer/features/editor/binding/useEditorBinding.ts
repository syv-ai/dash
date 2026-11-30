import { useCallback, useLayoutEffect } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import type { EditorController, Monaco } from './EditorController';

/**
 * The editor's one React effect on Monaco (refactor plan D10): after each render, the
 * pane's context goes to its controller, which does the rest outside React.
 * Returns what the widget's host calls as it mounts (with the widget) and
 * unmounts (with null).
 *
 * A layout effect: a widget mounted in this commit (its host is a child, so
 * it is bound by now) gets its models before the first paint, and what the
 * extensions publish renders again in the same frame.
 */
export function useEditorBinding<C>(
  controller: EditorController<C>,
  ctx: C,
): (editor: monacoEditor.IStandaloneDiffEditor | null, monaco?: Monaco) => void {
  useLayoutEffect(() => {
    controller.update(ctx);
  });
  return useCallback((editor, monaco) => controller.bind(editor, monaco), [controller]);
}
