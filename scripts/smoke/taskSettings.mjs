/** Opens Task settings on a task: `taskId`'s, else the app's first. */
export function openTaskSettings({ inPage }, taskId = null) {
  return inPage((id) => {
    const { openTaskSettings, useProjects } = window.__dashSmoke;
    openTaskSettings(id ?? Object.values(useProjects.getState().tasksByProject).flat()[0]?.id);
  }, taskId);
}
