import type { CreateTaskOptions } from '@shared/types';
import { folderSharers } from '@shared/folderSharing';
import { TaskModal } from '@renderer/features/tasks/views';
import { useReviewModes } from '@renderer/features/review';
import { useResource } from '@renderer/platform';
import { adoConfigured, ghLogin, knownBranches, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The new-task dialog while it is open (`openNewTask` opens it). */
export function NewTaskHost() {
  const open = useUi((s) => s.showTaskModal);
  const projectId = useUi((s) => s.taskModalProjectId);
  if (!open || !projectId) return null;
  return <NewTask key={projectId} projectId={projectId} />;
}

function NewTask({ projectId }: { projectId: string }) {
  const project = useProjects((s) => s.projects.find((p) => p.id === projectId));
  const tasks = useProjects((s) => s.tasksByProject[projectId]);
  // Pre-resolved so the issue picker and branch banner render at their final
  // size on first paint, instead of popping in mid-mount.
  const ghAvailable = useResource(ghLogin, 'app').data ?? false;
  const adoReady = useResource(adoConfigured, projectId).data ?? false;
  const known = useResource(knownBranches, project?.isGitRepo ? project.path : null).data;
  const fromPr = useUi((s) => s.taskModalFromPr);
  const mainTaskId = useUi((s) => s.taskModalMainTaskId);
  const defaults = useUi((s) => s.taskModalDefaults);
  const setOpen = useUi((s) => s.setShowTaskModal);

  async function create(options: CreateTaskOptions): Promise<boolean> {
    const created = await useProjects.getState().createTask(options, projectId);
    // A task started to review a PR enters review mode on it. createTask
    // selects the task it made.
    const newTaskId = useProjects.getState().activeTaskId;
    if (created && fromPr?.review && newTaskId) {
      const { pr } = fromPr;
      useReviewModes.getState().setMode(newTaskId, { provider: pr.provider, number: pr.number });
    }
    return created;
  }

  return (
    <TaskModal
      projectPath={project?.path ?? ''}
      projectId={projectId}
      isGitRepo={project?.isGitRepo ?? false}
      gitRemote={project?.gitRemote ?? null}
      inPlaceTasks={
        project
          ? folderSharers({ id: '', path: project.path, useWorktree: false }, tasks ?? [])
          : []
      }
      ghAvailable={ghAvailable}
      adoConfigured={adoReady}
      initialBranches={known?.branches}
      defaultRef={known?.defaultBranch?.ref}
      taskDefaults={defaults}
      mainTaskId={mainTaskId}
      onClose={() => setOpen(false)}
      onCreate={create}
    />
  );
}
