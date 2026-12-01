import { DeleteTaskModal } from '@renderer/features/tasks/views';
import { confirmDeleteTask } from '@renderer/features/tasks';
import { useUi } from '@renderer/state/ui';

/** The delete-task dialog, on `deleteTaskTarget` (`askDeleteTask`). */
export function DeleteTaskHost() {
  const task = useUi((s) => s.deleteTaskTarget);
  const setTarget = useUi((s) => s.setDeleteTaskTarget);
  if (!task) return null;
  return (
    <DeleteTaskModal task={task} onClose={() => setTarget(null)} onConfirm={confirmDeleteTask} />
  );
}
