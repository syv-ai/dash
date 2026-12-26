import { ipc } from '@renderer/platform';
import { caughtAs } from '@shared/caught';
import { startPrPick } from './prPick';
import { newTaskAccount } from './resources';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { useProjects, warmNewTask } from '@renderer/state/projects';
import { useUi, type TaskFromPr, type TaskModalDefaults } from '@renderer/state/ui';

/*
 * The new-task dialog's opening, the one writer of its state in `useUi`
 * (`taskModalProjectId`, `taskModalFromPr`, `taskModalMainTaskId`, `taskModalDefaults`,
 * `showTaskModal`): what the dialog needs is ready before it shows, so its
 * fields render with it applied.
 */

/** What the dialog opens with, read before it shows. */
interface TaskModalPrefill {
  defaults: TaskModalDefaults | null;
}

/** The account a new task there inherits, read so the dialog's first frame shows it; the dialog reads it again. */
async function readInheritedAccount(projectId: string, mainTaskId?: string): Promise<void> {
  if (useAccounts.getState().accounts.length < 2) return;
  await levelReading
    .ensure(newTaskAccount(projectId, mainTaskId))
    .catch(caughtAs('newTask.account', undefined));
}

/** The project's task defaults, read before the dialog shows, and the PR's head, fetched
 *  into a branch from now on (the dialog shows how that goes, `usePrPick`). */
async function prefillFor(
  projectId: string,
  { fromPr, mainTaskId }: { fromPr?: TaskFromPr; mainTaskId?: string },
): Promise<TaskModalPrefill> {
  // Read from the store (not a closure) so a freshly-created project resolves.
  const project = useProjects.getState().projects.find((p) => p.id === projectId);
  startPrPick(fromPr && project ? { projectId, cwd: project.path, pr: fromPr.pr } : null);
  if (!project) return { defaults: null };
  warmNewTask(project);
  const [resp] = await Promise.all([
    ipc().invoke('workspaceConfig:read', project.path),
    readInheritedAccount(projectId, mainTaskId),
  ]);
  return { defaults: resp.success ? (resp.data?.taskDefaults ?? null) : null };
}

/** Open the new-task dialog for `projectId`, from a PR or under a main task if given. The selection
 *  stays as it is until a task is created (`createTask` selects it), so Cancel loses nothing. */
export async function openNewTask(
  projectId: string,
  { fromPr, mainTaskId }: { fromPr?: TaskFromPr; mainTaskId?: string } = {},
): Promise<void> {
  const { defaults } = await prefillFor(projectId, { fromPr, mainTaskId });
  useUi.setState({
    taskModalProjectId: projectId,
    taskModalFromPr: fromPr ?? null,
    taskModalMainTaskId: mainTaskId ?? null,
    taskModalDefaults: defaults,
    showTaskModal: true,
  });
}
