import type { LevelPlace, LevelScope } from '@shared/leveledSettings';
import { databaseService } from '@main/db';
import { accountsService, homeAt, homeOf, jobOf, startHomeOf } from '@main/services/claude';
import { readLevel, setLevel } from '@main/services/levels';
import { memoryWatcher } from '@main/services/memory';
import { hasConversation, supervisorService, taskSessionService } from '@main/services/session';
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
  write(scope, accountId);
  // A project's memory is in its account's folder.
  await memoryWatcher.sync(databaseService.getAllProjects());
}

/** The account a task is on whatever the levels say: its conversation's. Null for a place without one. */
export function heldAccount(place: LevelPlace): string | null {
  const task = place.scope === 'task' ? databaseService.getTask(place.id) : null;
  return task && hasConversation(task) ? homeOf(task).id : null;
}

function write(scope: LevelScope, accountId: string | null): void {
  if (readLevel('account', scope).own === accountId) return;
  setLevel('account', scope, accountId);
  if (accountId !== null) {
    telemetryService.capture('setting_level_set', { setting: 'account', level: scope.scope });
  }
}

async function chooseForTask(taskId: string, accountId: string | null): Promise<void> {
  const task = databaseService.getTask(taskId);
  if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
  if (hasConversation(task)) {
    throw new IpcError(
      `"${task.name}" has a conversation on the account ${accountsService.nameOf(homeOf(task).id)}, and it stays there.`,
      'CONFLICT',
    );
  }
  write({ scope: 'task', id: taskId }, accountId);
  taskEvents.emitChanged(task.projectId);
  // A session nobody wrote to is no conversation: it goes, and the next is on the new account.
  if (!task.jobId || homeAt({ scope: 'task', id: taskId }).id === startHomeOf(task).id) return;
  const isUp = !task.archivedAt && supervisorService.mayRun(jobOf(task));
  await (isUp
    ? taskSessionService.restartAndStart(taskId, { fresh: true })
    : taskSessionService.restart(taskId, { fresh: true }));
}

const NAMED_USERS = 3;

/** Remove an account from Dash; its folder stays on disk. Refused, with who, while anything is on it. */
export function removeAccount(id: string): void {
  assertAccount(id);
  const names = new Set<string>();
  for (const level of databaseService.getLevelsSetTo('account', id)) {
    if (level.scope === 'app') names.add('all of Dash');
    else if (level.scope === 'project') names.add(databaseService.getProject(level.id)?.name ?? '');
    else names.add(databaseService.getTask(level.id)?.name ?? '');
  }
  for (const task of databaseService.getTasksInAccount(id)) names.add(task.name);
  if (names.size > 0) {
    const users = [...names];
    const rest = users.length - NAMED_USERS;
    const said = users.slice(0, NAMED_USERS).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
    throw new IpcError(
      `${accountsService.nameOf(id)} is still in use, by ${said}. Give those another account, or delete the tasks that ran on it, archived ones too.`,
      'CONFLICT',
    );
  }
  accountsService.remove(id);
}
