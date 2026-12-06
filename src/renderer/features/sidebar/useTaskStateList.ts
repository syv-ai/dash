import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { listedActivity, listTaskRows, type TaskStateRow } from './taskStates';

/** Every live task across projects, in the Projects view's order (`listTaskRows`). */
export function useTaskStateList(): TaskStateRow[] {
  const tasksByProject = useProjects((s) => s.tasksByProject);
  const projects = useProjects((s) => s.projects);
  const activity = useRuntime(useShallow((s) => listedActivity(s.taskActivity)));
  const unseen = useSettings((s) => s.unseenTaskIds);
  return useMemo(
    () => listTaskRows(tasksByProject, activity, unseen, projects),
    [tasksByProject, activity, unseen, projects],
  );
}
