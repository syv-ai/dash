import type { editor as monacoEditor } from 'monaco-editor';

/**
 * Monaco's context keys for what it opens over the text and closes on Escape.
 * Most of these Monaco closes through a keybinding that stops the key; the
 * hover hides on any keydown and lets it go on, so it reaches the window too.
 */
const OPEN_KEYS = [
  'editorHoverVisible',
  'suggestWidgetVisible',
  'findWidgetVisible',
  'parameterHintsVisible',
  'renameInputVisible',
  'referenceSearchVisible',
  'markersNavigationVisible',
  'messageVisible',
  'inlineSuggestionVisible',
] as const;

/** The scoped context key service every code editor has; Monaco's public types leave it out. */
interface WithContextKeys {
  contextKeyService?: { getContextKeyValue(key: string): unknown };
}

/** Whether `editor` shows something over its text that Escape closes (a hover, suggest, find). */
export function showsWidget(editor: monacoEditor.ICodeEditor): boolean {
  const keys = (editor as WithContextKeys).contextKeyService;
  return keys !== undefined && OPEN_KEYS.some((key) => keys.getContextKeyValue(key) === true);
}
