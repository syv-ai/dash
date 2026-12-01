import { devMemoryEvent, devMemoryProbe, onSelect, type StoreModule } from '@renderer/platform';
import { onTaskFolderReleased, selectActiveTask, useProjects } from '@renderer/state/projects';
import { useEditors } from './editorsStore';
import { restoreTreeCollapsed } from './editorTabsStore';
import { installShowRequests } from './showFile';

/** The dev memory log's events, detailed enough to pinpoint a leak: each
 *  editor opened or closed, as a count, never a path. */
function reportToMemoryLog(): () => void {
  const openEditors = (s: { byCwd: Record<string, unknown> }) => Object.keys(s.byCwd).length;
  const changes = onSelect(useEditors, openEditors, (open, prev) => {
    if (prev !== undefined)
      devMemoryEvent(open > prev ? 'editor.opened' : 'editor.closed', { open });
  });
  const probe = devMemoryProbe('editors', () => ({ open: openEditors(useEditors.getState()) }));
  return () => {
    changes();
    probe();
  };
}

/** The editor's boot module: the stored fold of its list column, main's
 *  show-file requests, closing the editor of a folder whose task is gone
 *  (no prompt for unsaved edits: the worktree went with it), and parking the
 *  editor of a task switched away from (switching back finds it as it was). */
export const editorModule: StoreModule = {
  name: 'editor',
  after: ['projects'],
  init({ add }) {
    restoreTreeCollapsed();
    add(installShowRequests());
    add(onTaskFolderReleased((path) => useEditors.getState().close(path)));
    add(
      onSelect(
        useProjects,
        (s) => selectActiveTask(s)?.path,
        (_path, prev) => {
          if (prev) useEditors.getState().park(prev);
        },
      ),
    );
    if (import.meta.env.DEV) add(reportToMemoryLog());
  },
};
