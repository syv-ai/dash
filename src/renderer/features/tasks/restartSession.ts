import type { ActivityState } from '@shared/activity';
import type { Task } from '@shared/types';
import { confirm, toast } from '@renderer/platform';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { sessionRegistry } from '@renderer/features/terminal/browser';

/** A live session, or a parked job that would wake with its old flags. */
export function hasSession(task: Pick<Task, 'jobId'>, state: ActivityState | undefined): boolean {
  return (!!state && state !== 'stopped') || !!task.jobId;
}

/** Whether "Restart session" has something to restart, or a terminal to start one in again: its start failed. */
export function canRestartSession(
  task: Pick<Task, 'id' | 'jobId' | 'archivedAt'>,
  state: ActivityState | undefined,
): boolean {
  return !task.archivedAt && (hasSession(task, state) || sessionRegistry.has(task.id));
}

/** The task's activity state as it is now. */
export const activityOf = (taskId: string): ActivityState | undefined =>
  useRuntime.getState().taskActivity[taskId]?.state;

/** Restart the task's session now, unasked; a failure shows a toast. */
export function restartNow(taskId: string): void {
  void sessionRegistry.restartAgent(taskId).catch((err: unknown) => {
    toast.failure('Failed to restart the session', err);
  });
}

// A restart kills the process, so a turn still running (or waiting on the
// person's answer) is cut off; the conversation itself resumes.
const MID_TURN = {
  title: 'Restart the session now?',
  message:
    'Claude is in the middle of a turn, which a restart cuts off. The session resumes the same conversation.',
  confirmLabel: 'Restart session',
};

/**
 * "Restart session": the same conversation in a fresh process, which reads
 * Dash's settings file and hooks as they are now. Mid-turn it asks first.
 */
export async function restartSession(taskId: string): Promise<void> {
  const task = selectTaskById(useProjects.getState(), taskId);
  const state = activityOf(taskId);
  if (!task || !canRestartSession(task, state)) return;
  if ((state === 'busy' || state === 'waiting') && !(await confirm(MID_TURN))) return;
  restartNow(taskId);
}
