import { devMemoryEvent, devMemoryProbe, onSelect, type StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { onTaskFolderReleased, selectActiveTask, useProjects } from '@renderer/state/projects';
import { editorCommands } from './commands';
import { useEditors } from './editorsStore';
import { followStoppedPages } from './editor/htmlScripts';
import { restoreListFolded } from './listFoldStore';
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
 *  show-file requests and the pages it had to stop, closing the editor of a folder whose task is gone
 *  (no prompt for unsaved edits: the worktree went with it), and parking the
 *  editor of a task switched away from (switching back finds it as it was),
 *  and its commands on the active task's tabs (reopen, split). */
export const editorModule: StoreModule = {
  name: 'editor',
  after: ['projects', 'keyboard'],
  init({ add }) {
    add(commands.register(editorCommands));
    restoreListFolded();
    add(installShowRequests());
    add(followStoppedPages());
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
