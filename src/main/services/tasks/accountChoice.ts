import type { LevelScope } from '@shared/leveledSettings';
import { tasksUnder } from '@shared/mainTask';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { accountsService, homeAt } from '@main/services/claude';
import { readLevel, setLevel } from '@main/services/levels';
import { memoryWatcher } from '@main/services/memory';
import {
  ConversationUnreadableError,
  taskConversation,
  taskSessionService,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { IpcError } from '@main/utils/errors';
import { taskEvents } from './taskEvents';

// Which account the app, a project or a task runs on, and what stands in the
// way: an account goes only when nothing is on it, and a conversation stays in
// the account it is in, as Dash moves none.

/** Refuses an id that is no account's. */
export function assertAccount(id: string): void {
  if (!accountsService.home(id)) {
    throw new IpcError('That account is no longer in Dash.', 'NOT_FOUND');
  }
}

/**
 * Set the account `scope` runs on; null leaves it to the wider levels. A change
 * above a task ends no session of it: Dash can't see a draft in one, or a message
 * on its way, so what runs goes on where it is until its next start.
 */
export async function chooseAccount(scope: LevelScope, accountId: string | null): Promise<void> {
  if (accountId !== null) assertAccount(accountId);
  if (scope.scope === 'task') return chooseForTask(scope.id, accountId);
  if (scope.scope === 'project' && !databaseService.getProject(scope.id)) {
    throw new IpcError(`No Dash project ${scope.id}`, 'NOT_FOUND');
  }
  if (!write(scope, accountId)) return;
  counted(scope, accountId);
  // A project's memory is in its account's folder.
  await memoryWatcher.sync(databaseService.getAllProjects());
}

/** Whether that changed what `scope` sets itself. */
function write(scope: LevelScope, accountId: string | null): boolean {
  if (readLevel('account', scope).own === accountId) return false;
  setLevel('account', scope, accountId);
  return true;
}

function counted(scope: LevelScope, accountId: string | null): void {
  if (accountId === null) return;
  telemetryService.capture('setting_level_set', { setting: 'account', level: scope.scope });
}

const tasksUnderIt = (task: StoredTask): StoredTask[] =>
  tasksUnder(databaseService.getTasks(task.projectId), task.id);

/** Refuses to take `task` off the account its conversation is in, or may be in; `onto`: unless that is this one. */
function assertMayMove(task: StoredTask, onto?: string): void {
  const conversation = taskConversation(task);
  if (conversation.exists === 'no' || conversation.home.id === onto) return;
  if (conversation.exists === 'unknown') {
    throw new ConversationUnreadableError(conversation.home);
  }
  throw new IpcError(
    `"${task.name}" has a conversation on the account ${accountsService.nameOf(conversation.home.id)}, and it stays there.`,
    'CONFLICT',
  );
}

/**
 * A task's own account, which the tasks under it inherit. One with a
 * conversation stays where that is, so its value changes only for those under
 * it. Nothing is half done: when its session can't follow, the value goes back.
 */
async function chooseForTask(taskId: string, accountId: string | null): Promise<void> {
  const task = databaseService.getTask(taskId);
  if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
  const scope: LevelScope = { scope: 'task', id: taskId };
  const isForUnder = tasksUnderIt(task).length > 0 && taskConversation(task).exists !== 'no';
  if (!isForUnder) assertMayMove(task);
  const before = readLevel('account', scope).own;
  if (!write(scope, accountId)) return;
  taskEvents.emitChanged(task.projectId);
  const undo = () => {
    // Unless another choice was made meanwhile.
    if (readLevel('account', scope).own !== accountId) return;
    setLevel('account', scope, before);
    taskEvents.emitChanged(task.projectId);
  };
  if (!isForUnder) {
    try {
      await taskSessionService.followAccount(taskId, undo);
      // A start under way as this was chosen can have taken a first prompt.
      const now = databaseService.getTask(taskId);
      if (now) assertMayMove(now, homeAt(scope).id);
    } catch (err) {
      undo();
      throw err;
    }
  }
  counted(scope, accountId);
}
