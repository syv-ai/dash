import { useMemo } from 'react';
import type { TabChoices, TabLevels } from '@shared/sidebarTabs';
import type { Task } from '@shared/types';
import { projectSidebarTabs } from '@renderer/features/projects';
import { useResource } from '@renderer/platform';
import { selectProjectById, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';

/** A task's three levels of tab choices as they are held now, and whether its project's is in yet. */
export function tabLevels(
  projects: ReturnType<typeof useProjects.getState>,
  task: Task,
  app: TabChoices,
): { levels: TabLevels; known: boolean } {
  const path = selectProjectById(projects, task.projectId)?.path;
  const project = path === undefined ? null : projectSidebarTabs.get(path);
  return {
    levels: { task: task.sidebarTabs, project: project?.data, app },
    known: !project || project.data !== undefined || project.status === 'error',
  };
}

/** `tabLevels`' levels, followed; it reads the project's choice the first time. */
export function useTabLevels(task: Task): TabLevels {
  const path = useProjects((s) => selectProjectById(s, task.projectId)?.path ?? null);
  const project = useResource(projectSidebarTabs, path).data;
  const app = useSettings((s) => s.taskSidebarTabs);
  return useMemo(
    () => ({ task: task.sidebarTabs, project, app }),
    [task.sidebarTabs, project, app],
  );
}
