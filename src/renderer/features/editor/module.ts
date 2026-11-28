import type { StoreModule } from '@renderer/platform';
import { onTaskFolderReleased } from '@renderer/state/projects';
import { useEditors } from './editorsStore';
import { restoreTreeCollapsed } from './editorTabsStore';
import { installShowRequests } from './showFile';

/** The editor's boot module: the stored fold of its list column, main's
 *  show-file requests, and closing the editor of a folder whose task is gone
 *  (no prompt for unsaved edits: the worktree went with it). */
export const editorModule: StoreModule = {
  name: 'editor',
  after: ['projects'],
  init({ add }) {
    restoreTreeCollapsed();
    add(installShowRequests());
    add(onTaskFolderReleased((path) => useEditors.getState().close(path)));
  },
};
