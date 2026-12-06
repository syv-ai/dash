import type { editor as monacoEditor } from 'monaco-editor';
import { EDITOR_FONT_PX } from './editorWidth';
import { SCROLL_RAIL_WIDTH_PX } from '@renderer/ui/components';

export interface DiffLook {
  editable: boolean;
  wordWrap: boolean;
  /** Two columns (base | working) instead of the inline diff. An unchanged
   *  file is never split: inline, with nothing to mark, it is a plain editor. */
  sideBySide: boolean;
  /** The file has changes to mark (+/- signs, the overview strip). */
  changed: boolean;
  /** Comment icons sit in the gutter: widen it to hold them. */
  commentGutter: boolean;
}

/** The diff widget's options for how a pane shows its file. */
export function diffOptions({
  editable,
  wordWrap,
  sideBySide,
  changed,
  commentGutter,
}: DiffLook): monacoEditor.IDiffEditorConstructionOptions {
  return {
    originalEditable: false,
    readOnly: !editable,
    renderSideBySide: sideBySide,
    // Monaco falls back to inline below this width.
    renderSideBySideInlineBreakpoint: 600,
    compactMode: !sideBySide,
    renderGutterMenu: false,
    contextmenu: false,
    fontSize: EDITOR_FONT_PX,
    lineNumbers: 'on',
    // Nothing draws in the glyph margin (blame and comments live elsewhere).
    glyphMargin: false,
    lineNumbersMinChars: 3,
    // The gap between line numbers and code: room for the diff's +/- signs,
    // or the comment icons, and no more.
    lineDecorationsWidth: commentGutter ? 30 : changed ? 22 : 10,
    scrollBeyondLastLine: false,
    wordWrap: wordWrap ? 'on' : 'off',
    // No overview rails beside the code (the diff's strip read as a grey
    // slab). The diff editor forces its sub-editors' minimap off; threads,
    // comments and notes show on the review rail (`ReviewRail`).
    renderOverviewRuler: false,
    overviewRulerBorder: false,
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    // Slim scrollbars, only when the content overflows, faint until hovered
    // (their colours are the theme's). Monaco reserves the vertical one's
    // width whether it shows or not, so the code never shifts; that column
    // is the review rail's too, the slider drawn over its bars.
    scrollbar: {
      vertical: 'auto',
      horizontal: 'auto',
      verticalScrollbarSize: SCROLL_RAIL_WIDTH_PX,
      horizontalScrollbarSize: 8,
      useShadows: false,
    },
    guides: { highlightActiveIndentation: 'always' },
  };
}
