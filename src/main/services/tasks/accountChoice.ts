import { caughtAs } from '@shared/caught';
import type { HeldValue, LevelPlace, LevelScope } from '@shared/leveledSettings';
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
  tellRestartFailures,
  type RestartFailure,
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

/** Set the account `scope` runs on; null leaves it to the wider levels. */
export async function chooseAccount(scope: LevelScope, accountId: string | null): Promise<void> {
  if (accountId !== null) assertAccount(accountId);
  if (scope.scope === 'task') return chooseForTask(scope.id, accountId);
  if (scope.scope === 'project' && !databaseService.getProject(scope.id)) {
    throw new IpcError(`No Dash project ${scope.id}`, 'NOT_FOUND');
  }
  if (!write(scope, accountId)) return;
  counted(scope, accountId);
  followAccounts(scope.scope === 'project' ? databaseService.getTasks(scope.id) : allTasks());
  // A project's memory is in its account's folder.
  await memoryWatcher.sync(databaseService.getAllProjects());
}

/** The account a task is on whatever the levels say: its conversation's. Null for a place without one. */
export function heldAccount(place: LevelPlace): HeldValue | null {
  const task = place.scope === 'task' ? databaseService.getTask(place.id) : null;
  const conversation = task ? taskConversation(task) : null;
  if (!task || !conversation || conversation.exists === 'no') return null;
  return { value: conversation.home.id, setsUnder: tasksUnderIt(task).length > 0 };
}

/** Every project's tasks, archived ones too. */
const allTasks = (): StoredTask[] =>
  databaseService.getAllProjects().flatMap(({ id }) => databaseService.getTasks(id));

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

/**
 * After a change above `tasks`: what runs of them on another account than they
 * start on now, unwritten, starts again there (followAccount). In the
 * background, as the change itself is made; what fails is told together.
 */
export function followAccounts(tasks: readonly StoredTask[]): void {
  if (accountsService.isOnlyDefault()) return;
  const failures: RestartFailure[] = [];
  const tell = (failure: RestartFailure) => void failures.push(failure);
  const following = tasks
    .filter((task) => !task.archivedAt)
    .map((task) =>
      taskSessionService
        .followAccount(task.id, { tell })
        .catch(caughtAs('accounts.follow', undefined)),
    );
  void Promise.all(following).then(() => tellRestartFailures(failures));
}

const tasksUnderIt = (task: StoredTask): StoredTask[] =>
  tasksUnder(databaseService.getTasks(task.projectId), task.id);

/** Refuses to take `task` off the account its conversation is in, or may be in; `onto`: unless that is this one. */
function assertMayMove(task: StoredTask, onto?: string): void {
  const conversation = taskConversation(task);
  if (conversation.exists === 'no' || conversation.home.id === onto) return;
  if (conversation.exists === 'unknown') {
    throw new ConversationUnreadableError(task.name, conversation.home);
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
  const under = tasksUnderIt(task);
  const isForUnder = under.length > 0 && taskConversation(task).exists !== 'no';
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
      // Its failure is this call's to tell.
      await taskSessionService.followAccount(taskId, { retireAsleep: true, undo, tell: () => {} });
      // A start under way as this was chosen can have taken a first prompt.
      const now = databaseService.getTask(taskId);
      if (now) assertMayMove(now, homeAt(scope).id);
    } catch (err) {
      undo();
      throw err;
    }
  }
  counted(scope, accountId);
  followAccounts(under);
}

const NAMED_USERS = 3;

/**
 * Remove an account from Dash; its folder stays on disk. Refused, with who,
 * while anything is on it: a level, a job, a conversation, or a start under way.
 */
export function removeAccount(id: string): void {
  assertAccount(id);
  const name = accountsService.nameOf(id);
  const [starting] = taskSessionService.startsIn(id);
  if (starting) {
    const task = databaseService.getTask(starting);
    throw new IpcError(
      `"${task?.name}" is starting on ${name}, so it can't be removed now.`,
      'CONFLICT',
    );
  }
  const names = new Set<string>();
  /** What a main task set for tasks it no longer has under it, its own conversation being elsewhere. */
  const unused: LevelScope[] = [];
  for (const level of databaseService.getLevelsSetTo('account', id)) {
    if (level.scope === 'app') names.add('all of Dash');
    else if (level.scope === 'project') names.add(databaseService.getProject(level.id)?.name ?? '');
    else if (setsForNone(level.id, id)) unused.push(level);
    else names.add(databaseService.getTask(level.id)?.name ?? '');
  }
  for (const task of allTasks()) if (isOn(task, id)) names.add(task.name);
  if (names.size > 0) {
    const users = [...names];
    const rest = users.length - NAMED_USERS;
    const said = users.slice(0, NAMED_USERS).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
    throw new IpcError(
      `${name} is still in use, by ${said}. Give those another account, or delete the tasks that ran on it, archived ones too.`,
      'CONFLICT',
    );
  }
  for (const level of unused) setLevel('account', level, null);
  accountsService.remove(id);
}

/** Whether the task's job, or its conversation, is in the account. */
function isOn(task: StoredTask, accountId: string): boolean {
  if (task.sessionHome !== null) return task.sessionHome === accountId;
  const conversation = taskConversation(task);
  return conversation.exists !== 'no' && conversation.home.id === accountId;
}

/** Whether a task's own value, `accountId`, decides for no task: its conversation is in another, and none is under it. */
function setsForNone(taskId: string, accountId: string): boolean {
  const task = databaseService.getTask(taskId);
  if (!task || tasksUnderIt(task).length > 0) return false;
  const conversation = taskConversation(task);
  return conversation.exists !== 'no' && conversation.home.id !== accountId;
}
