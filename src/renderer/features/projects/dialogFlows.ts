import type { Project } from '@shared/types';
import type { DeleteProjectOptions } from '@shared/taskOptions';
import { useProjects } from '@renderer/state/projects';
import { isAbortError } from '@renderer/platform';
import { useUi } from '@renderer/state/ui';
import { archivedProjectTasks } from './resources';

/** Open the new-project dialog. */
export function openAddProject(): void {
  useUi.getState().setShowAddProjectModal(true);
}

/** The new-project dialog's last step: close it, open the project, and offer ADO setup for an ADO remote. */
export async function finishProjectCreation(projectId: string): Promise<void> {
  useUi.getState().setShowAddProjectModal(false);
  await useProjects.getState().openCreatedProject(projectId);
  useUi.getState().offerAdoSetup(projectId);
}

/**
 * Open the delete-project dialog on the project `id`. An archived project's
 * tasks are read afresh first, so the dialog opens with them; a read that
 * fails opens it too, saying so. A later ask that supersedes the read wins.
 */
export async function askDeleteProject(id: string): Promise<void> {
  const { projects, archivedProjects } = useProjects.getState();
  const listed = projects.find((p) => p.id === id);
  if (listed) {
    useUi.getState().setDeleteProjectTarget(listed);
    return;
  }
  const archived = archivedProjects.find((p) => p.id === id);
  if (!archived) return;
  try {
    await archivedProjectTasks.refresh(id);
  } catch (err) {
    if (isAbortError(err)) return;
  }
  useUi.getState().setDeleteProjectTarget(archived);
}

/** Open the project settings dialog on the project `id`. */
export function openProjectSettings(id: string): void {
  const project = useProjects.getState().projects.find((p) => p.id === id);
  if (project) useUi.getState().setProjectSettingsTarget(project);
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
