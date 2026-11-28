import type { ITheme as XtermTheme } from '@xterm/xterm';
import type { editor as monacoEditor } from 'monaco-editor';
import { defineMonacoThemeFromTerminal, themeNameFor } from '../../monacoTheme';
import type { EditorExtension, Monaco } from '../EditorController';

export interface EditorTheme {
  isDark: boolean;
  terminalTheme: XtermTheme;
}

/** Define the editor's theme from the terminal's and make it Monaco's. Before
 *  a widget exists too, so its first paint matches. */
export function applyTheme(monaco: Monaco, { isDark, terminalTheme }: EditorTheme): void {
  const name = themeNameFor(isDark);
  defineMonacoThemeFromTerminal(monaco, name, isDark, terminalTheme);
  monaco.editor.setTheme(name);
}

export interface AppearanceContext extends EditorTheme {
  /** The widget's options; a new object applies them. */
  options: monacoEditor.IDiffEditorConstructionOptions;
}

/**
 * Keeps a mounted widget's options and theme with the pane's. The theme is
 * re-applied a frame later: it reads the page's role tokens, and the page's
 * theme class flips after the render that says so.
 */
export function appearanceExtension(): EditorExtension<AppearanceContext> {
  return {
    attach({ diff, monaco }) {
      let frame: number | null = null;
      return {
        update(ctx, prev) {
          if (ctx.options !== prev.options) diff.updateOptions(ctx.options);
          if (ctx.isDark === prev.isDark && ctx.terminalTheme === prev.terminalTheme) return;
          if (frame !== null) cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            frame = null;
            applyTheme(monaco, ctx);
          });
        },
        dispose() {
          if (frame !== null) cancelAnimationFrame(frame);
        },
      };
    },
  };
}
