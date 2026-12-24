import { request } from '@renderer/platform';
import { selectLiveTasks, selectTaskById, useProjects } from '@renderer/state/projects';
import { liveSessionIds, useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { memoryTaskOf } from './memoryView';

/**
 * Show a task's memory: select the task and have its sidebar open on Agent's
 * Memory pane (shown narrow if it was collapsed), which takes the ask once
 * it mounts. The entry point for a task menu's "Memories".
 */
export function showTaskMemory(taskId: string): void {
  const task = selectTaskById(useProjects.getState(), taskId);
  if (!task) return;
  useProjects.getState().selectTask(task.projectId, task.id);
  useUi.getState().setMemoryRequestTaskId(task.id);
}

/**
 * Show a project's memory: in the Agent tab of a task already awake
 * (`memoryTaskOf`), else on the project's page, so that no sleeping session
 * is woken to read it.
 */
export async function showProjectMemory(projectId: string): Promise<void> {
  const live = liveSessionIds(useRuntime.getState().taskActivity);
  const awake = selectLiveTasks(useProjects.getState(), projectId)
    .map((t) => t.id)
    .filter((id) => live.includes(id));
  // One awake needs no picking.
  const lastActive = awake.length > 1 ? await lastActiveOf(awake) : {};
  const state = useProjects.getState();
  const tasks = selectLiveTasks(state, projectId);
  const task = memoryTaskOf(tasks, state.activeTaskId, awake, lastActive);
  if (task) {
    showTaskMemory(task.id);
    return;
  }
  state.showProject(projectId);
  useUi.getState().setMemoryRequestProjectId(projectId);
}

/** When each task's conversation last changed; empty when main can't say: any awake task will do then. */
async function lastActiveOf(taskIds: string[]): Promise<Record<string, number | null>> {
  try {
    return await request('task:lastActive', taskIds);
  } catch (error) {
    console.warn('[showProjectMemory] task:lastActive failed:', error);
    return {};
  }
}
