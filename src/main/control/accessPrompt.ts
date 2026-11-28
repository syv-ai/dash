import { app, BrowserWindow, ipcMain } from 'electron';
import { sendTo } from '@main/utils/broadcast';
import { randomUUID } from 'crypto';

/** The renderer's answer (preload `answerOrchestratorAccess`; the preload can't import it). */
export const ACCESS_ANSWER_CHANNEL = 'app:orchestratorAccessAnswer';

/** How long the prompt waits for the person; `dashctl` waits a little longer. */
const ANSWER_TIMEOUT_MS = 90_000;

/**
 * Bring Dash's window to the front and ask, in the renderer, whether an agent
 * outside Dash may control it (`app:orchestratorAccessRequest`). Resolves true
 * on Allow; false on Deny, on no answer in time, and when Dash has no window
 * or the ask doesn't reach it.
 */
export function askInWindow(): Promise<boolean> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  if (!win) return Promise.resolve(false);
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === 'darwin') app.focus({ steal: true });
  win.focus();

  const id = randomUUID();
  return new Promise((resolve) => {
    const finish = (allowed: boolean) => {
      clearTimeout(timer);
      ipcMain.removeListener(ACCESS_ANSWER_CHANNEL, onAnswer);
      resolve(allowed);
    };
    const onAnswer = (_event: unknown, answer: unknown) => {
      const a = answer as { id?: unknown; allowed?: unknown } | null;
      if (a?.id === id) finish(a.allowed === true);
    };
    const timer = setTimeout(() => {
      sendTo(win, 'app:orchestratorAccessRequestEnded', { id });
      finish(false);
    }, ANSWER_TIMEOUT_MS);
    ipcMain.on(ACCESS_ANSWER_CHANNEL, onAnswer);
    // An ask that never reached the window can't be answered: deny now, not in 90 s.
    if (!sendTo(win, 'app:orchestratorAccessRequest', { id })) finish(false);
  });
}
