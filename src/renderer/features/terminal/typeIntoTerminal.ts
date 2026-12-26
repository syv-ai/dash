import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { sessionRegistry } from './engine/SessionRegistry';
import { clock, toast } from '@renderer/platform';
import { withoutControlChars } from '@shared/controlText';

const SESSION_WAIT_MS = 15_000;
// After connecting, the pane fits and redraws; let that settle before typing.
const SETTLE_MS = 500;

/**
 * Open the task and put `text` in its session's prompt, unsent, for the user
 * to review and send. Multi-line text goes in as a bracketed paste, so its
 * newlines don't submit it. The markers are written directly rather than via
 * xterm's paste(), which adds them only once it has seen Claude Code turn
 * bracketed paste on, and a pane that just attached may not have. False (with
 * an error toast) when the session can't be reached, and (with a toast saying
 * so) while it waits on an answer: at a permission prompt the typed keys
 * would answer it, a digit picking an option. That toast's "Type anyway"
 * types it after all, since the waiting state can outlive a prompt already
 * answered.
 */
export function typeIntoTerminal(taskId: string, text: string): Promise<boolean> {
  return type(taskId, text, false);
}

async function type(taskId: string, text: string, anyway: boolean): Promise<boolean> {
  const task = selectTaskById(useProjects.getState(), taskId);
  useProjects.getState().setActiveTask(taskId);
  const session = await sessionRegistry.whenLive(taskId, SESSION_WAIT_MS);
  if (!session) {
    toast.error(`Could not reach ${task?.name ?? 'the task'}'s session`);
    return false;
  }
  await new Promise<void>((settle) => clock.after(SETTLE_MS, settle));
  if (!anyway && useRuntime.getState().taskActivity[taskId]?.state === 'waiting') {
    toast.info(`${task?.name ?? 'The task'} is waiting for your answer`, {
      description: 'Answer it in the terminal, then try again.',
      action: { label: 'Type anyway', onClick: () => void type(taskId, text, true) },
    });
    return false;
  }
  const typed = withoutControlChars(text);
  session.writeInput(typed.includes('\n') ? `\x1b[200~${typed}\x1b[201~` : typed);
  session.focus();
  return true;
}
