import { bus } from '@renderer/platform';
import { useEditorTabs } from './editorTabsStore';
import { useListFold } from './listFoldStore';
import { previewKind } from './editor/previewDocument';

/*
 * `dashctl show`: main sends `app:showFile`, the file opens in its task's
 * editor (`editorTabsStore.show`; the pane applies it, `EditorPane`), and the
 * task's sidebar puts it on screen once that task is the one open: at once
 * for the open task, else when the person next opens it (the layout's
 * module, which knows when the sidebar shows the editor).
 */

/** Listen for main's show requests, for every task, until the returned stop
 *  (a boot module, `app/boot.ts`). A Markdown or HTML file opens rendered,
 *  unless lines or its source are asked for. */
export function installShowRequests(): () => void {
  return bus.on('app:showFile', ({ taskId, path, lines, source }) =>
    useEditorTabs.getState().show(taskId, path, {
      lines,
      rendered: !source && !lines && previewKind(path) !== null,
    }),
  );
}

/** The show of `taskId`'s file still waiting to come on screen (its nonce),
 *  or null. */
export function pendingShow(taskId: string): number | null {
  const p = useEditorTabs.getState().shown[taskId];
  return p && !p.onScreen ? p.nonce : null;
}

/** The editor shows expanded: the list column folds to the task rail beside
 *  it, in the tree toggle's motion (at once in a split just mounting), so the
 *  shown file has the room. */
export function putShownOnScreen(taskId: string, nonce: number): void {
  useListFold.getState().setListFolded(true);
  useEditorTabs.getState().markShownOnScreen(taskId, nonce);
}
