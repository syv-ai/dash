import { DeleteTaskModal } from './DeleteTaskModal';
import { confirmDeleteTask } from './dialogFlows';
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
