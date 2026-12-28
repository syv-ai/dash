import { choiceToShow, showsConversation as shows } from '@shared/showsConversation';
import type { Task } from '@shared/types';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';

/** Whether the task's session shows as a conversation now; else its terminal does. */
export function showsConversation(taskId: string): boolean {
  const task = selectTaskById(useProjects.getState(), taskId);
  return !!task && shows(task, useSettings.getState().showConversation);
}

/** The same for the task on screen, as it changes; false for none. */
export const useShowsConversation = (task: Task | null): boolean =>
  useSettings((s) => !!task && shows(task, s.showConversation));

/** Shows the task's terminal in place of its conversation. */
export async function showTerminal(taskId: string): Promise<void> {
  const projects = useProjects.getState();
  const task = selectTaskById(projects, taskId);
  const byDefault = useSettings.getState().showConversation;
  if (task) await projects.setShowConversation(task, choiceToShow(false, byDefault));
}
