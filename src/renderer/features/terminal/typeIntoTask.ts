import { selectTaskById, useProjects } from '@renderer/state/projects';
import { sessionRegistry } from './engine/SessionRegistry';
import { clock, toast } from '@renderer/platform';

const SESSION_WAIT_MS = 15_000;
// After connecting, the pane fits and redraws; let that settle before typing.
const SETTLE_MS = 500;

/**
 * Open the task and put `text` in its session's prompt, unsent, for the user
 * to review and send. Multi-line text goes in as a bracketed paste, so its
 * newlines don't submit it. The markers are written directly rather than via
 * xterm's paste(), which adds them only once it has seen Claude Code turn
 * bracketed paste on, and a pane that just attached may not have. False (with
 * an error toast) when the session can't be reached.
 */
export async function typeIntoTask(taskId: string, text: string): Promise<boolean> {
  const task = selectTaskById(useProjects.getState(), taskId);
  useProjects.getState().setActiveTask(taskId);
  const session = await sessionRegistry.whenLive(taskId, SESSION_WAIT_MS);
  if (!session) {
    toast.error(`Could not reach ${task?.name ?? 'the task'}'s session`);
    return false;
  }
  await new Promise<void>((settle) => clock.after(SETTLE_MS, settle));
  session.writeInput(text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text);
  session.focus();
  return true;
}
