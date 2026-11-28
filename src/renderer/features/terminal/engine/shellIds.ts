/** A task's shell drawer terminals are `shell:<taskId>`, and the tabs added
 *  beside it `shell:<taskId>:<tab>`. Only this module builds the names. */
export const taskShellId = (taskId: string, tab?: string): string =>
  tab === undefined ? `shell:${taskId}` : `shell:${taskId}:${tab}`;
