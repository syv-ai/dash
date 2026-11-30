import type { IDisposable, IPosition, IRange } from 'monaco-editor';
import { openLink } from '@renderer/platform';
import { monaco } from '../monaco-workers';
import { openFileAt } from '../openFileAt';

/** A position as the empty range at it. */
function toRange(at: IRange | IPosition): IRange {
  return 'startLineNumber' in at
    ? at
    : {
        startLineNumber: at.lineNumber,
        startColumn: at.column,
        endLineNumber: at.lineNumber,
        endColumn: at.column,
      };
}

/**
 * Go-to-definition (⌘-click, F12) and peek's "open" into another file open
 * that file in a tab of the active task's editor and reveal the target there;
 * the editor's own file is left to Monaco, which moves within it. A link in
 * the text or a hover opens through Dash's link port (D167), ahead of
 * Monaco's own openers, whose `window.open` and `location.href` it never
 * reaches.
 */
export function registerOpeners(): IDisposable {
  const editor = monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, selectionOrPosition) {
      if (resource.scheme !== 'file') return false;
      if (source.getModel()?.uri.toString() === resource.toString()) return false;
      const range = selectionOrPosition ? toRange(selectionOrPosition) : undefined;
      return openFileAt(resource.fsPath, range);
    },
  });
  const links = monaco.editor.registerLinkOpener({
    open(uri) {
      // `command:` runs one of the editor's own commands (a hover's action), never leaves the app.
      if (uri.scheme === 'command') return false;
      void openLink(uri.toString());
      return true;
    },
  });
  return {
    dispose() {
      links.dispose();
      editor.dispose();
    },
  };
}
