import { choosesForUnder } from '@shared/leveledSettings';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { accountsService } from '@main/services/claude';
import { readLevel } from '@main/services/levels';
import {
  activityEvents,
  isMidTurn,
  taskConversation,
  taskSessionService,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { errorResponse, IpcError } from '@main/utils/errors';
import { toastRenderer } from '@main/utils/toast';
import { caught } from '@shared/caught';
import { chooseAccount, placedAccount } from './accountChoice';

/**
 * The moves of a task's conversation to another account. Its whole history is
 * sent on that one from then on, so only the person asks for it, for one task
 * at a time: the renderer's own request is the one caller, never a change of a
 * level, and never the control API.
 *
 * One asked for during a turn waits for its end, in memory: a quit forgets it,
 * and the conversation is where it was.
 */
class ConversationMoves {
  /** By task, what stops the wait of a move for its turn's end. */
  private readonly waiting = new Map<string, () => void>();

  async move(taskId: string, accountId: string): Promise<{ waits: boolean }> {
    // The last word counts, also when it is to stay.
    this.callOff(taskId);
    return { waits: (await this.attempt(taskId, accountId, false)) === 'busy' };
  }

  /** Call off the task's move, if one waits. */
  private callOff(taskId: string): void {
    this.waiting.get(taskId)?.();
    this.waiting.delete(taskId);
  }

  /** Move now, or, where a turn runs, once it has ended. */
  private async attempt(
    taskId: string,
    accountId: string,
    afterTurn: boolean,
  ): Promise<'moved' | 'busy'> {
    const to = accountsService.home(accountId);
    const task = databaseService.getTask(taskId);
    if (!to) throw new IpcError('That account is no longer in Dash.', 'NOT_FOUND');
    if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
    const conversation = taskConversation(task);
    if (conversation.exists === 'no') {
      // Nothing to send on another account: a choice like any other.
      await chooseAccount({ scope: 'task', id: taskId }, accountId);
      return 'moved';
    }
    if (conversation.home.id === accountId) return 'moved';
    const outcome = await taskSessionService.moveConversation(taskId, to, ownAfter(task, to.id));
    if (outcome === 'busy') this.wait(taskId, accountId);
    else telemetryService.capture('task_account_switched', { after_turn: afterTurn });
    return outcome;
  }

  private wait(taskId: string, accountId: string): void {
    const look = () => {
      if (isMidTurn(taskId)) return;
      this.callOff(taskId);
      this.attempt(taskId, accountId, true).catch((err: unknown) => {
        const task = databaseService.getTask(taskId);
        // Deleted or shelved meanwhile: nobody waits for it any more.
        if (!task || databaseService.isTaskShelved(task)) return;
        caught('conversationMoves.afterTurn', err);
        toastRenderer({
          kind: 'error',
          title: `${task.name}'s conversation was not moved`,
          description: errorResponse(err).error,
          key: `move-refused:${taskId}`,
          lasting: true,
        });
      });
    };
    this.callOff(taskId);
    activityEvents.on('change', look);
    this.waiting.set(taskId, () => activityEvents.off('change', look));
    // It may have ended just now.
    look();
  }
}

/**
 * What the task sets itself once its conversation is on `accountId`: that one,
 * which the tasks under it that set none inherit; undefined to leave a choice
 * made for those alone.
 */
function ownAfter(task: StoredTask, accountId: string): string | undefined {
  const place = { scope: 'task', id: task.id } as const;
  const { held } = placedAccount(place);
  const isForUnder = held !== null && choosesForUnder(readLevel('account', place).own, held);
  return isForUnder ? undefined : accountId;
}

export const conversationMoves = new ConversationMoves();
