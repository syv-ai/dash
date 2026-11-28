import { create } from 'zustand';
import type { TaskFromPr, TaskModalDefaults } from '@renderer/features/tasks/views';
import { ipc } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/*
 * The new-task dialog's opening: the project it is for (`useUi`'s
 * `taskModalProjectId`), the PR it starts from and the project's task
 * defaults, read before it shows so its fields render with them applied.
 */

interface NewTaskState {
  /** The PR the task is being started from (the project page's Pull
   *  requests), set each time the dialog opens. */
  fromPr: TaskFromPr | null;
  /** The project's `taskDefaults` (prefill only). */
  defaults: TaskModalDefaults | null;
}

export const useNewTask = create<NewTaskState>(() => ({ fromPr: null, defaults: null }));

/** Open the new-task dialog for `projectId`, from `fromPr` if given. */
export async function openNewTask(projectId: string, fromPr?: TaskFromPr): Promise<void> {
  useProjects.getState().setActiveProject(projectId);
  useNewTask.setState({ fromPr: fromPr ?? null });
  useUi.getState().setTaskModalProjectId(projectId);
  // Read from the store (not a closure) so a freshly-created project resolves.
  const project = useProjects.getState().projects.find((p) => p.id === projectId);
  let defaults: TaskModalDefaults | null = null;
  if (project) {
    const resp = await ipc().readWorkspaceConfig(project.path);
    defaults = resp.success ? (resp.data?.taskDefaults ?? null) : null;
  }
  useNewTask.setState({ defaults });
  useUi.getState().setShowTaskModal(true);
}
