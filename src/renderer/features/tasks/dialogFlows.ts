import type { DeleteTaskOptions } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The delete-task dialog's confirm: delete the task it shows; the dialog closes either way. */
export async function confirmDeleteTask(options?: DeleteTaskOptions): Promise<void> {
  const target = useUi.getState().deleteTaskTarget;
  if (!target) return;
  try {
    await useProjects.getState().deleteTask(target, options);
  } finally {
    useUi.getState().setDeleteTaskTarget(null);
  }
}
