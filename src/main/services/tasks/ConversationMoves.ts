import { choosesForUnder } from '@shared/leveledSettings';
import type { MoveAnswer, StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { accountsService } from '@main/services/claude';
import { readLevel } from '@main/services/levels';
import {
  activityEvents,
  isMidTurn,
  startHomeOf,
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
  /** By task, the number of the last request, to stay among them: only that one still counts. */
  private readonly latest = new Map<string, number>();
  /** By task, settled once the requests before have come to their end. */
  private readonly before = new Map<string, Promise<unknown>>();
  private requests = 0;
  /** By task, the account the move under way takes its conversation from: to ask for that one is to stay. */
  private readonly leaving = new Map<string, string>();

  /**
   * Put the task's conversation on `accountId`, or keep it there: that calls off
   * a move that waits or has begun, and says so where it came too late for that.
   */
  async move(taskId: string, accountId: string): Promise<MoveAnswer> {
    const isToStay = (this.leaving.get(taskId) ?? this.accountOf(taskId)) === accountId;
    const request = ++this.requests;
    this.latest.set(taskId, request);
    this.stopWaiting(taskId);
    const outcome = await this.inTurn(taskId, async (): Promise<MoveAnswer['outcome']> => {
      // Not moved back: what is there now is already the other account's to read.
      if (isToStay && this.accountOf(taskId) !== accountId) return 'tooLate';
      return this.attempt(taskId, accountId, request, false);
    });
    return { outcome, on: this.accountOf(taskId) };
  }

  /** The account the task's conversation is on, or its next start. */
  private accountOf(taskId: string): string {
    const task = databaseService.getTask(taskId);
    if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
    return startHomeOf(task).id;
  }

  /** One request of a task's after the other. */
  private inTurn<T>(taskId: string, work: () => Promise<T>): Promise<T> {
    const result = Promise.allSettled([this.before.get(taskId)]).then(work);
    const settled = Promise.allSettled([result]).then(() => {
      if (this.before.get(taskId) === settled) this.before.delete(taskId);
    });
    this.before.set(taskId, settled);
    return result;
  }

  private stopWaiting(taskId: string): void {
    this.waiting.get(taskId)?.();
    this.waiting.delete(taskId);
  }

  /** Move now, or, where a turn runs, once it has ended. */
  private async attempt(
    taskId: string,
    accountId: string,
    request: number,
    afterTurn: boolean,
  ): Promise<MoveAnswer['outcome']> {
    const isWanted = () => this.latest.get(taskId) === request;
    if (!isWanted()) return 'calledOff';
    const to = accountsService.home(accountId);
    const task = databaseService.getTask(taskId);
    if (!to) throw new IpcError('That account is no longer in Dash.', 'NOT_FOUND');
    if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
    const conversation = taskConversation(task);
    if (conversation.exists === 'no') {
      // Nothing to send on another account: a choice like any other.
      await chooseAccount({ scope: 'task', id: taskId }, accountId);
      return 'there';
    }
    if (conversation.home.id === accountId) return 'there';
    const own = ownAfter(task, to.id);
    this.leaving.set(taskId, conversation.home.id);
    const outcome = await taskSessionService
      .moveConversation(taskId, to, own, isWanted)
      .finally(() => this.leaving.delete(taskId));
    if (outcome === 'calledOff' || (outcome === 'busy' && !isWanted())) return 'calledOff';
    if (outcome === 'busy') {
      this.wait(taskId, accountId, request);
      return 'waits';
    }
    telemetryService.capture('task_account_switched', { after_turn: afterTurn });
    return 'there';
  }

  private wait(taskId: string, accountId: string, request: number): void {
    const look = () => {
      if (isMidTurn(taskId)) return;
      this.stopWaiting(taskId);
      this.inTurn(taskId, () => this.attempt(taskId, accountId, request, true)).catch(
        (err: unknown) => {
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
        },
      );
    };
    this.stopWaiting(taskId);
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
