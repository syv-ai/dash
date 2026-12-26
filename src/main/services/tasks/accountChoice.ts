import type { LevelPlace, LevelScope, Placement } from '@shared/leveledSettings';
import { tasksUnder } from '@shared/mainTask';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { accountsService, homeAt, homeOf, jobOf } from '@main/services/claude';
import { readLevel, setLevel } from '@main/services/levels';
import { memoryWatcher } from '@main/services/memory';
import {
  ConversationUnreadableError,
  supervisorService,
  taskConversation,
  taskSessionService,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { IpcError } from '@main/utils/errors';
import { taskEvents } from './taskEvents';

// Which account the app, a project or a task runs on, and what stands in the
// way: an account goes only when nothing is on it, and no choice here takes a
// conversation out of the account it is in: `conversationMoves` alone does.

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

/** What ties a task to an account whatever the levels say: its conversation, or for now a session that runs. */
export function placedAccount(place: LevelPlace): Placement {
  const task = place.scope === 'task' ? databaseService.getTask(place.id) : undefined;
  if (!task) return { held: null, runsOn: null };
  const conversation = taskConversation(task);
  if (conversation.exists !== 'no') {
    const setsUnder = tasksUnderIt(task).length > 0;
    return { held: { value: conversation.home.id, setsUnder }, runsOn: null };
  }
  const { id } = homeOf(task);
  const isElsewhere = id !== homeAt(place).id && supervisorService.mayRun(jobOf(task));
  return { held: null, runsOn: isElsewhere ? id : null };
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
    `"${task.name}" has a conversation on ${accountsService.nameOf(conversation.home.id)}. To move it, pick the account in the task's menu or Details.`,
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
      `${name} is still in use, by ${said}. Give them another account, or restart or delete the tasks on it, archived ones too.`,
      'CONFLICT',
    );
  }
  for (const level of unused) setLevel('account', level, null);
  accountsService.remove(id);
}

/** How many open tasks, the orchestrator's too but no archived project's, are on each account, by its id. */
export function countTasksByAccount(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const project of databaseService.getAllProjects()) {
    if (project.archivedAt) continue;
    for (const task of databaseService.getTasks(project.id)) {
      if (task.archivedAt) continue;
      const { id } = homeOf(task);
      counts[id] = (counts[id] ?? 0) + 1;
    }
  }
  return counts;
}

/** Every project's tasks, archived ones too. */
const allTasks = (): StoredTask[] =>
  databaseService.getAllProjects().flatMap(({ id }) => databaseService.getTasks(id));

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
