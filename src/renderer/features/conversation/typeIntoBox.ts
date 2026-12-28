import { useProjects } from '@renderer/state/projects';
import { focus } from '@renderer/state/keyboard';
import { addToDraft } from './draftStore';
import { showsConversation } from './showsConversation';

/**
 * Open the task and put `text` in its message box, after what is there, unsent.
 * It may quote others (a review, a CI log), so it goes in as pasted, as it does
 * into the terminal. False for a task whose terminal shows.
 */
export function typeIntoBox(taskId: string, text: string): boolean {
  if (!showsConversation(taskId)) return false;
  useProjects.getState().setActiveTask(taskId);
  addToDraft(taskId, text);
  focus.land('agent');
  return true;
}
