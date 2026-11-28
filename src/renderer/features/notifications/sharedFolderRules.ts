import type { Project, Task } from '@shared/types';
import { canShareFolder } from '@shared/folderSharing';

type TasksByProject = Record<string, Task[]>;

export interface SharedFolderOffender {
  projectName: string;
  path: string;
  tasks: string[];
}

/** Non-worktree, live tasks in one folder that may not share it (a task on a
 *  branch needs its folder to itself, see folderSharing). */
export function sharedFolderOffenders(
  tasksByProject: TasksByProject,
  projects: readonly Project[],
): SharedFolderOffender[] {
  const offenders: SharedFolderOffender[] = [];
  for (const [projectId, tasks] of Object.entries(tasksByProject)) {
    const groups = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.useWorktree || t.archivedAt) continue;
      const list = groups.get(t.path) ?? [];
      list.push(t);
      groups.set(t.path, list);
    }
    for (const [path, group] of groups) {
      if (group.some((t, i) => group.some((u, j) => i < j && !canShareFolder(t, u)))) {
        const project = projects.find((p) => p.id === projectId);
        offenders.push({
          projectName: project?.name ?? projectId,
          path,
          tasks: group.map((t) => t.name),
        });
      }
    }
  }
  return offenders;
}

/** The shared-folder warning's list: `"project": "a", "b"; …`. */
export function sharedFolderSummary(offenders: readonly SharedFolderOffender[]): string {
  return offenders
    .map((o) => `"${o.projectName}": ${o.tasks.map((n) => `"${n}"`).join(', ')}`)
    .join('; ');
}
