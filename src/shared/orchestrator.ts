import type { Project, StoredTask, Task, TaskPatch } from './types';

/*
 * Dash's orchestrator: one task that belongs to no project the person added,
 * kept in a built-in project whose folder is Dash's own, in its data folder.
 * Its rows have fixed ids, so every part of Dash knows them without a lookup.
 */

/** The built-in project the orchestrator's task lives in; never listed. */
export const ORCHESTRATOR_PROJECT_ID = 'dash-orchestrator-project';

/** The orchestrator's folder, in Dash's data folder. */
export const ORCHESTRATOR_FOLDER_NAME = 'orchestrator';

/** The orchestrator's task. Id-safe, as a control-API caller header needs. */
export const ORCHESTRATOR_TASK_ID = 'dash-orchestrator';

export function isOrchestratorProject(projectId: string): boolean {
  return projectId === ORCHESTRATOR_PROJECT_ID;
}

export function isOrchestratorTask(taskOrId: string | { id: string }): boolean {
  return (typeof taskOrId === 'string' ? taskOrId : taskOrId.id) === ORCHESTRATOR_TASK_ID;
}

/**
 * Why the task can't take these settings when it is Dash's orchestrator,
 * whoever asks: it keeps Dash access and its protection, and it never skips
 * permission prompts, since its tools reach every project. Null for any other
 * task, and for settings the orchestrator may take.
 */
export function orchestratorRefusal(
  taskId: string,
  settings: Pick<TaskPatch, 'dashAccess' | 'protected' | 'permissionMode'>,
): string | null {
  if (!isOrchestratorTask(taskId)) return null;
  if (settings.dashAccess === false || settings.protected === false) {
    return "Dash's orchestrator keeps Dash access and its protection";
  }
  if (settings.permissionMode === 'bypassPermissions') {
    return "Dash's orchestrator can't skip permission prompts: it reaches every project";
  }
  return null;
}

/** The orchestrator's rows: as `task:orchestrator` answers them, its task
 *  with its token totals, or as a holder that keeps the totals apart has them. */
export interface Orchestrator<T extends Task = StoredTask> {
  project: Project;
  task: T;
}
