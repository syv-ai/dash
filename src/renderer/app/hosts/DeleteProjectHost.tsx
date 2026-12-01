import type { Project } from '@shared/types';
import { DeleteProjectModal } from '@renderer/features/projects/views';
import { confirmDeleteProject } from '@renderer/features/projects';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The delete-project dialog, on `deleteProjectTarget` (`askDeleteProject`). */
export function DeleteProjectHost() {
  const project = useUi((s) => s.deleteProjectTarget);
  if (!project) return null;
  return <DeleteProject project={project} />;
}

function DeleteProject({ project }: { project: Project }) {
  const listed = useProjects((s) => s.tasksByProject[project.id]);
  const archived = useUi((s) => s.deleteProjectArchivedTasks);
  const setTarget = useUi((s) => s.setDeleteProjectTarget);
  return (
    <DeleteProjectModal
      project={project}
      tasks={listed ?? archived}
      onClose={() => setTarget(null)}
      onConfirm={confirmDeleteProject}
    />
  );
}
