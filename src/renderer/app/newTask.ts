import { ipc } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useUi, type TaskFromPr, type TaskModalDefaults } from '@renderer/state/ui';

/*
 * The new-task dialog's opening, the one writer of its state in `useUi`
 * (`taskModalProjectId`, `taskModalFromPr`, `taskModalDefaults`,
 * `showTaskModal`): what the dialog needs is ready before it shows, so its
 * fields render with it applied.
 */

/** What the dialog opens with, read before it shows. */
interface TaskModalPrefill {
  defaults: TaskModalDefaults | null;
}

/**
 * Ready the dialog for `projectId` (from `fromPr` if given). The seam for
 * any work the dialog waits on: the project's task defaults today; a PR's
 * branch prepared for the task joins them here.
 */
async function prefillFor(projectId: string, _fromPr?: TaskFromPr): Promise<TaskModalPrefill> {
  // Read from the store (not a closure) so a freshly-created project resolves.
  const project = useProjects.getState().projects.find((p) => p.id === projectId);
  if (!project) return { defaults: null };
  const resp = await ipc().readWorkspaceConfig(project.path);
  return { defaults: resp.success ? (resp.data?.taskDefaults ?? null) : null };
}

/** Open the new-task dialog for `projectId`, from `fromPr` if given. */
export async function openNewTask(projectId: string, fromPr?: TaskFromPr): Promise<void> {
  useProjects.getState().setActiveProject(projectId);
  const { defaults } = await prefillFor(projectId, fromPr);
  useUi.setState({
    taskModalProjectId: projectId,
    taskModalFromPr: fromPr ?? null,
    taskModalDefaults: defaults,
    showTaskModal: true,
  });
}
