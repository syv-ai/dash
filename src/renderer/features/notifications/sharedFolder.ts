import { allTasksLoaded, useProjects } from '@renderer/state/projects';
import { toast, type Unsubscribe } from '@renderer/platform';
import { sharedFolderOffenders, sharedFolderSummary } from './sharedFolderRules';

/**
 * Warn once per run about tasks on a branch that share a folder (from before
 * Dash kept one such task per folder): they would resume each other's
 * sessions and switch branches under each other. Asked once every project's
 * tasks have loaded.
 */
export function warnSharedFolders(): Unsubscribe {
  let fired = false;
  const check = () => {
    if (fired) return;
    const { projects, tasksByProject } = useProjects.getState();
    if (!allTasksLoaded(projects.length, tasksByProject)) return;
    // Tasks with no branch share a folder by design (folderSharing).
    const offenders = sharedFolderOffenders(tasksByProject, projects);
    if (offenders.length === 0) return;
    fired = true;
    toast.error('Multiple tasks share a directory', {
      description: `A task on a branch needs its folder to itself, or the tasks switch branches under each other. Archive the extras: ${sharedFolderSummary(offenders)}`,
      key: 'duplicate-task-dirs',
      lasting: true,
    });
  };
  check();
  return useProjects.subscribe((s, prev) => {
    if (s.tasksByProject !== prev.tasksByProject || s.projects !== prev.projects) check();
  });
}
