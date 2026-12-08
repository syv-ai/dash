import { focus, type Command } from '@renderer/state/keyboard';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useEditors } from './editorsStore';
import { selectLayout, useEditorTabs } from './editorTabsStore';
import { showEditor } from './openFileAt';
import { editorPaneId } from './paneIds';
import { activePath } from './tabs/editorLayout';

const activeTask = () => selectActiveTask(useProjects.getState()) ?? null;

/** The active task's editor, while it is open. */
function openEditor() {
  const task = activeTask();
  const open = task && useEditors.getState().byCwd[task.path];
  return task && open && !open.hidden ? task : null;
}

/** The editor's commands that act on the active task's tabs from anywhere. */
export const editorCommands: readonly Command[] = [
  {
    id: 'tab.reopen',
    label: 'Reopen closed tab',
    category: 'Editor',
    keys: { darwin: ['Meta+Shift+t'], other: ['Ctrl+Shift+t'] },
    enabled: () => {
      const task = activeTask();
      return !!task && (useEditorTabs.getState().closed[task.id]?.length ?? 0) > 0;
    },
    run: () => {
      const task = activeTask();
      if (!task) return;
      useEditorTabs.getState().reopen(task.id);
      showEditor(task);
    },
  },
  {
    id: 'editor.split',
    label: 'Split editor',
    category: 'Editor',
    keys: { darwin: ['Meta+\\'], other: ['Ctrl+\\'] },
    enabled: () => {
      const task = openEditor();
      const layout = task && selectLayout(task.id)(useEditorTabs.getState());
      return !!layout && layout.groups.length < 2 && activePath(layout) !== null;
    },
    run: () => {
      const task = openEditor();
      if (!task) return;
      const tabs = useEditorTabs.getState();
      const path = activePath(selectLayout(task.id)(tabs));
      if (!path) return;
      tabs.open(task.id, path, { toSide: true });
      // The new group mounts on the next render: the landing waits for it.
      focus.land(editorPaneId(selectLayout(task.id)(useEditorTabs.getState()).focused));
    },
  },
];
