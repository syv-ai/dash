import { caught } from '@shared/caught';
import type { BypassAvailability, Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { planSessionSettingChange, type SessionSettingChange } from './sessionSettingPlan';
import { confirm, toast } from '@renderer/platform';
import { bypassAvailability } from './resources';
import { activityOf, hasSession, restartNow } from './restartSession';

/** Whether Claude Code's settings let a session in `cwd` skip permissions, read now; null when unknown. */
function readBypassAvailability(cwd: string): Promise<BypassAvailability | null> {
  return bypassAvailability.refresh(cwd).catch((err: unknown) => {
    caught('sessionSetting.bypass', err);
    return null;
  });
}

function save(task: Task, change: SessionSettingChange): Promise<Task | null> {
  const store = useProjects.getState();
  switch (change.setting) {
    case 'dashAccess':
      return store.setDashAccess(task, change.to);
    case 'permissionMode':
      return store.updateTask(task, { permissionMode: change.to });
    case 'model':
      return store.updateTask(task, { model: change.to });
    case 'extraArgs':
      return store.setLaunchOptions(task, { extraArgs: change.to });
    case 'addDirs':
      return store.setLaunchOptions(task, { addDirs: change.to });
    case 'effort':
      return store.setLaunchOptions(task, { effort: change.to });
    case 'env':
      return store.setLaunchOptions(task, { env: change.to });
    case 'denyInsteadOfPrompting':
      return store.setLaunchOptions(task, { denyInsteadOfPrompting: change.to });
  }
}

/**
 * Change a task's session setting: confirm, save, and restart a session so it
 * resumes under the new value. Resolves with the saved task, or null when
 * nothing changed; the restart isn't awaited.
 */
export async function applySessionSetting(
  task: Task,
  change: SessionSettingChange,
): Promise<Task | null> {
  const toBypass = change.setting === 'permissionMode' && change.to === 'bypassPermissions';
  const plan = planSessionSettingChange({
    task,
    change,
    hasSession: hasSession(task, activityOf(task.id)),
    bypass: toBypass ? await readBypassAvailability(task.path) : null,
  });
  if (plan.kind === 'none') return null;
  if (plan.kind === 'blocked') {
    toast.error(plan.reason);
    return null;
  }
  if (plan.confirm && !(await confirm(plan.confirm))) return null;
  const updated = await save(task, change);
  if (updated && plan.restart) restartNow(task.id);
  return updated;
}
