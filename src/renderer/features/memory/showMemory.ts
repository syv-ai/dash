import {
  selectLiveTasks,
  selectProjectById,
  selectTaskById,
  useProjects,
} from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { memoryTaskOf } from './memoryView';
import { toast } from '@renderer/platform';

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
 * Show a project's memory in the Agent tab of a task (`memoryTaskOf`); a
 * project with no open task says so instead.
 */
export function showProjectMemory(projectId: string): void {
  const state = useProjects.getState();
  const task = memoryTaskOf(selectLiveTasks(state, projectId), state.activeTaskId);
  if (task) {
    showTaskMemory(task.id);
    return;
  }
  const name = selectProjectById(state, projectId)?.name ?? 'this project';
  toast.info(`Memory shows in a task's Agent tab. Start a task in ${name} to see it.`);
}
