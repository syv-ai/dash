import type { DeleteProjectOptions } from '@shared/taskOptions';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The new-project dialog's last step: close it, open the project, and offer ADO setup for an ADO remote. */
export async function finishProjectCreation(projectId: string): Promise<void> {
  useUi.getState().setShowAddProjectModal(false);
  await useProjects.getState().openCreatedProject(projectId);
  useUi.getState().offerAdoSetup(projectId);
}

/** The delete-project dialog's confirm: delete the project it shows, then close it. */
export async function confirmDeleteProject(options: DeleteProjectOptions): Promise<void> {
  const target = useUi.getState().deleteProjectTarget;
  if (!target) return;
  await useProjects.getState().deleteProject(target, options);
  useUi.getState().setDeleteProjectTarget(null);
}
