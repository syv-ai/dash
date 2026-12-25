import { request } from '@renderer/platform';
import { selectLiveTasks, selectTaskById, useProjects } from '@renderer/state/projects';
import { caught } from '@shared/caught';
import type { ActivityInfo } from '@shared/activity';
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
  const candidates = awakeTaskIds(projectId);
  // One awake needs no picking.
  const lastActive = candidates.length > 1 ? await lastActiveOf(candidates) : {};
  const state = useProjects.getState();
  const tasks = selectLiveTasks(state, projectId);
  // Asked again: one may have gone to sleep over the read.
  const task = memoryTaskOf(tasks, state.activeTaskId, awakeTaskIds(projectId), lastActive);
  if (task) {
    showTaskMemory(task.id);
    return;
  }
  state.showProject(projectId);
  useUi.getState().setMemoryRequestProjectId(projectId);
}

/** The supervisor's own word that the job is gone: showing its task would start one that resumes it. */
const jobFailed = (info: ActivityInfo | undefined): boolean =>
  info?.state === 'error' && info.error?.type === 'supervisor';

/** The project's tasks with a session to show as it is, none started for it. */
function awakeTaskIds(projectId: string): string[] {
  const activity = useRuntime.getState().taskActivity;
  const live = new Set(liveSessionIds(activity));
  return selectLiveTasks(useProjects.getState(), projectId)
    .map((t) => t.id)
    .filter((id) => live.has(id) && !jobFailed(activity[id]));
}

/** When each task's conversation last changed; empty when main can't say: any awake task will do then. */
async function lastActiveOf(taskIds: string[]): Promise<Record<string, number | null>> {
  try {
    return await request('task:lastActive', taskIds);
  } catch (error) {
    caught('memory.lastActive', error, 'the last active times were not read');
    return {};
  }
}
