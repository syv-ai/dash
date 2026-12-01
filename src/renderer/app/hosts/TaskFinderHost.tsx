import { TaskFinder } from '@renderer/features/sidebar/views';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The ⌘K task finder while it is open. */
export function TaskFinderHost() {
  const open = useUi((s) => s.taskFinderOpen);
  const setOpen = useUi((s) => s.setTaskFinderOpen);
  const selectTask = useProjects((s) => s.selectTask);
  if (!open) return null;
  return <TaskFinder onSelectTask={selectTask} onClose={() => setOpen(false)} />;
}
