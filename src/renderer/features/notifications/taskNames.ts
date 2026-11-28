import type { Task } from '@shared/types';

/** Task names by id, across projects. */
export function taskNamesOf(tasksByProject: Record<string, Task[]>): Record<string, string> {
  const names: Record<string, string> = {};
  for (const tasks of Object.values(tasksByProject)) {
    for (const t of tasks) names[t.id] = t.name;
  }
  return names;
}
