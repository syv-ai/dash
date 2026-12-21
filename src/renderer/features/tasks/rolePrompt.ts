import type { Task } from '@shared/types';
import { confirm } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { activityOf, hasSession, restartNow } from './restartSession';

const RESTART_FOR_PROMPT = {
  title: 'Restart with this role prompt?',
  message:
    'Changing it restarts the session, which resumes the same conversation. That conversation keeps the prompt it started with until its next compaction (/compact).',
  confirmLabel: 'Restart session',
};

/**
 * Save the orchestrator's role prompt (null: Dash's own). A session holding
 * the old one asks first and restarts, as a task's settings do
 * (applySessionSetting); a cancel saves nothing. True once saved.
 */
export async function applyRolePrompt(task: Task, to: string | null): Promise<boolean> {
  const restart = hasSession(task, activityOf(task.id));
  if (restart && !(await confirm(RESTART_FOR_PROMPT))) return false;
  useSettings.getState().setOrchestratorPrompt(to);
  if (restart) restartNow(task.id);
  return true;
}
