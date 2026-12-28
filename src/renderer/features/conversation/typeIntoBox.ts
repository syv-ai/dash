import { withoutControlChars } from '@shared/controlText';
import { useProjects } from '@renderer/state/projects';
import { focus } from '@renderer/state/keyboard';
import { draftOf, setDraft } from './draftStore';
import { showsConversation } from './showsConversation';

/**
 * Open the task and put `text` in its message box, after what is there, unsent.
 * It may quote others (a review, a CI log), so it goes in as pasted, as it does
 * into the terminal. False for a task whose terminal shows.
 */
export function typeIntoBox(taskId: string, text: string): boolean {
  if (!showsConversation(taskId)) return false;
  useProjects.getState().setActiveTask(taskId);
  const draft = draftOf(taskId);
  const gap = draft && !/\s$/.test(draft) ? '\n' : '';
  setDraft(taskId, `${draft}${gap}${withoutControlChars(text)}`, 'pasted');
  focus.land('agent');
  return true;
}
