import type { Uri } from 'monaco-editor';
import { StandaloneServices } from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js';
import { IOpenerService } from 'monaco-editor/esm/vs/platform/opener/common/opener.js';
import { openLink } from '@renderer/platform';

let installed = false;

/** Monaco's opener service: what the editor's text, hovers and diagnostics open a link through. */
export const editorOpener = () => StandaloneServices.get(IOpenerService);

/**
 * Every link the editor opens (one clicked in the text, one in a hover, a
 * `command:` too) goes through Dash's link port, ahead of Monaco's own
 * openers, whose `window.open` and `location.href` it never reaches. Once per
 * window.
 */
export function installLinkOpener(): void {
  if (installed) return;
  installed = true;
  // On the service, not `monaco.editor.registerLinkOpener`: that parses the
  // link Monaco found into a URI first, and its `toString()` encodes a query's
  // `=` and `&`, so a mailto: subject or a page's query wouldn't survive.
  editorOpener().registerOpener({
    open(target: string | Uri) {
      // As Monaco's own external opener spells a URI (`_doOpenExternal`).
      void openLink(typeof target === 'string' ? target : encodeURI(target.toString(true)));
      return Promise.resolve(true);
    },
  });
}
