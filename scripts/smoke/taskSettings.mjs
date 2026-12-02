/**
 * Opens Task settings on a task (by id, else the app's first) through `until`,
 * which retries: this evaluate fails some runs under load with "Promise was
 * collected" (its dynamic imports' promise never settles), and setting the
 * target again is harmless.
 */
export function openTaskSettings({ until }, taskId = null) {
  return until(async (id) => {
    const { useProjects } = await import('/state/projects/index.ts');
    const { useUi } = await import('/state/ui/index.ts');
    const tasks = Object.values(useProjects.getState().tasksByProject).flat();
    const task = id ? tasks.find((t) => t.id === id) : tasks[0];
    useUi.getState().setTaskSettingsTarget(task);
    return true;
  }, taskId);
}
