import type { Project } from '@shared/types';
import type { DeleteProjectOptions } from '@shared/taskOptions';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The new-project dialog's last step: close it, open the project, and offer ADO setup for an ADO remote. */
export async function finishProjectCreation(projectId: string): Promise<void> {
  useUi.getState().setShowAddProjectModal(false);
  await useProjects.getState().openCreatedProject(projectId);
  useUi.getState().offerAdoSetup(projectId);
}

/**
 * The delete-project dialog's confirm: delete the project it shows, then close
 * it. A delete that fails (main's toast says why) leaves the dialog open.
 */
export async function confirmDeleteProject(
  project: Project,
  options: DeleteProjectOptions,
): Promise<void> {
  if (!(await useProjects.getState().deleteProject(project, options))) return;
  if (useUi.getState().deleteProjectTarget?.id === project.id)
    useUi.getState().setDeleteProjectTarget(null);
}
