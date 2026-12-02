import { bringToFront } from '@main/utils/appWindow';
import { sendTo } from '@main/utils/broadcast';
import { randomUUID } from 'crypto';

/** How long the prompt waits for the person; `dashctl` waits a little longer. */
const ANSWER_TIMEOUT_MS = 90_000;

/** The open prompts, by id: each one's settle. */
const pending = new Map<string, (allowed: boolean) => void>();

/** Bring Dash's window to the front and ask whether an agent outside Dash may use it.
 *  Resolves true on Allow; false on Deny, on no answer in time, and when Dash has
 *  no window or the ask doesn't reach it. */
export function askInWindow(): Promise<boolean> {
  const win = bringToFront({ steal: true });
  if (!win) return Promise.resolve(false);

  const id = randomUUID();
  return new Promise((resolve) => {
    const finish = (allowed: boolean) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(allowed);
    };
    const timer = setTimeout(() => {
      sendTo(win, 'app:orchestratorAccessRequestEnded', { id });
      finish(false);
    }, ANSWER_TIMEOUT_MS);
    pending.set(id, finish);
    // An ask that never reached the window can't be answered: deny now, not in 90 s.
    if (!sendTo(win, 'app:orchestratorAccessRequest', { id })) finish(false);
  });
}

/** The person's Allow / Deny for an open prompt; an answer to none (late, or
 *  already settled) does nothing. */
export function answerOrchestratorAccess(answer: { id: string; allowed: boolean }): void {
  pending.get(answer.id)?.(answer.allowed);
}
