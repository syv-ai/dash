import { withoutControlChars } from '@shared/controlText';
import { useProjects } from '@renderer/state/projects';
import { focus } from '@renderer/state/keyboard';
import { typeIntoTerminal } from '@renderer/features/terminal/browser';
import { draftOf, setDraft } from './dockStore';
import { showsConversation } from './showsConversation';

/**
 * Open the task and put `text` in its message box, after what is there, unsent,
 * for the user to review and send. It may quote others (a review, a CI log), so it
 * goes in as pasted, as it does into the terminal. False when its session's terminal can't take
 * it (`typeIntoTerminal`).
 */
export async function typeIntoTask(taskId: string, text: string): Promise<boolean> {
  if (!showsConversation(taskId)) return typeIntoTerminal(taskId, text);
  useProjects.getState().setActiveTask(taskId);
  const draft = draftOf(taskId);
  const gap = draft && !/\s$/.test(draft) ? '\n' : '';
  setDraft(taskId, `${draft}${gap}${withoutControlChars(text)}`, 'pasted');
  focus.land('agent');
  return true;
}
