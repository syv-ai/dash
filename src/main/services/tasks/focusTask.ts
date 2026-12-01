import { bringToFront, mainWindow } from '@main/utils/appWindow';
import { sendTo } from '@main/utils/broadcast';
import type { EventArgs, MainEvent } from '@shared/ipc';
import type { ShowFileRequest } from '@shared/showFile';
import type { PrRef } from '@shared/types';

/**
 * Bring Dash's window to the front and send it `channel`. The caller is usually
 * another app's agent, so on macOS Dash takes focus from it. Returns false when
 * Dash has no window open.
 */
function sendToFront<K extends MainEvent>(channel: K, ...args: EventArgs<K>): boolean {
  const win = bringToFront({ steal: true });
  return win ? sendTo(win, channel, ...args) : false;
}

/**
 * Bring Dash's window to the front on a task (the control API's `tasks.open`).
 * The renderer selects the project and the task on `app:focusTask`.
 */
export function focusTaskInWindow(target: { taskId: string; projectId: string }): boolean {
  return sendToFront('app:focusTask', target);
}

/**
 * Bring Dash's window to the front on a task in review mode for a PR (the
 * control API's `review.open`). The renderer selects the task, enters review
 * mode for the PR and shows the task's sidebar, on `app:openPr`.
 */
export function openPrInWindow(target: { taskId: string; projectId: string; pr: PrRef }): boolean {
  return sendToFront('app:openPr', target);
}

/**
 * Show a file in a task's editor (the control API's `show`): the renderer
 * opens it on `app:showFile`, at once when the task is the one open, else
 * when the person next opens it. Dash doesn't take focus: the caller is the
 * task's own agent, whose person is usually in Dash already.
 * Returns false when Dash has no window open.
 */
export function showInWindow(request: ShowFileRequest): boolean {
  const win = mainWindow();
  return win ? sendTo(win, 'app:showFile', request) : false;
}
