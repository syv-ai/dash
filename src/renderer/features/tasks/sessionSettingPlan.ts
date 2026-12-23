import type {
  BypassAvailability,
  PermissionMode,
  SessionPermissionMode,
  Task,
  TaskModel,
} from '@shared/types';
import type { TaskEnvChange, TaskEnvValue } from '@shared/taskEnv';
import { normalizeAddDirs, sameAddDirs } from '@shared/addDirs';
import { EFFORT_LABELS, type TaskEffort } from '@shared/effort';
import { isOrchestratorTask } from '@shared/orchestrator';

/**
 * What changing a task's session settings takes.
 *
 * None of them applies to a running session live. Dash dispatches a session
 * as `claude --bg` with the mode and model as flags (`supervisorSession.ts`),
 * and the supervisor respawns the job with those same flags. Dash access is
 * baked into the task's settings file at dispatch. So a task with a session
 * restarts: a fresh job that resumes the same conversation with the new flag.
 *
 * - Permission mode: Claude Code can't enter bypassPermissions in a session
 *   started without it (permission-modes docs).
 * - Model: `/model <name>` switches live but also saves the user's default
 *   (model-config docs), and pty keystrokes would land in whatever the person
 *   is typing; only the picker's `s` key is session-only, and driving a picker
 *   blind isn't reliable. So the model restarts too (owner's call, 2026-11-27).
 */

export type SessionSettingChange =
  | { setting: 'permissionMode'; to: PermissionMode }
  | { setting: 'model'; to: TaskModel }
  | { setting: 'dashAccess'; to: boolean }
  /** The person's own flags, as typed; null for none. */
  | { setting: 'extraArgs'; to: string | null }
  /** Extra folders the session may read and edit (`--add-dir`). */
  | { setting: 'addDirs'; to: string[] }
  /** `--effort`; null → Settings → Claude's default. */
  | { setting: 'effort'; to: TaskEffort | null }
  /** The task's own env vars, all of them; null keeps a saved value. */
  | { setting: 'env'; to: TaskEnvChange }
  | { setting: 'denyInsteadOfPrompting'; to: boolean };

/** Whose session a setting is for. */
export type SessionOwner = 'task' | 'orchestrator';

/** What a setting's text calls the one its session is for. */
export const SESSION_SUBJECT: Record<SessionOwner, string> = {
  task: 'this task',
  orchestrator: 'the orchestrator',
};

/** The task fields a session setting change reads. */
export type SessionSettingsOf = Pick<
  Task,
  | 'id'
  | 'permissionMode'
  | 'model'
  | 'dashAccess'
  | 'extraArgs'
  | 'addDirs'
  | 'effort'
  | 'env'
  | 'denyInsteadOfPrompting'
>;

/** Whether `patch` leaves the saved env as it is: the same names, each value kept. */
export function sameEnv(
  saved: Readonly<Record<string, TaskEnvValue>>,
  patch: Readonly<TaskEnvChange>,
): boolean {
  const keys = Object.keys(patch);
  return (
    keys.length === Object.keys(saved).length && keys.every((k) => patch[k] === null && k in saved)
  );
}

/** The saved env as a patch that changes nothing: every value kept. */
export function keepEnv(saved: Readonly<Record<string, TaskEnvValue>>): TaskEnvChange {
  return Object.fromEntries(Object.keys(saved).map((k) => [k, null]));
}

/** Whether the change leaves the setting as it is (extra arguments compare trimmed). */
function isUnchanged(task: SessionSettingsOf, change: SessionSettingChange): boolean {
  if (change.setting === 'extraArgs') {
    return (task.extraArgs?.trim() || null) === (change.to?.trim() || null);
  }
  if (change.setting === 'addDirs') return sameAddDirs(task.addDirs, change.to);
  if (change.setting === 'env') return sameEnv(task.env, change.to);
  return task[change.setting] === change.to;
}

/** Names as the picker shows them; `plan` and `dontAsk` only a session reports. */
export const MODE_LABELS: Record<SessionPermissionMode, string> = {
  default: 'Default',
  plan: 'Plan',
  acceptEdits: 'Accept edits',
  auto: 'Auto',
  dontAsk: "Don't ask",
  bypassPermissions: 'Yolo',
};

/** Names as the model picker shows them. */
export const MODEL_LABELS: Record<TaskModel, string> = {
  default: 'Default',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
};

export interface SettingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
}

export type SessionSettingPlan =
  | { kind: 'none' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'apply'; restart: boolean; confirm: SettingConfirm | null };

const BYPASS_RISK =
  'Yolo skips every permission prompt: Claude runs edits and shell commands without asking, with nothing to stop a prompt injection.';
// The orchestrator's tools reach every project, so its prompts guard far more
// than one checkout: the person is told what stops waiting on them.
const ORCHESTRATOR_BYPASS_RISK =
  "Yolo stops the orchestrator asking you before anything. Every dashctl write in every project goes ahead: creating, messaging, restarting, configuring and deleting tasks, deleting their branches, adding and configuring projects. So does reading and writing files in Dash's data folder. Text it reads from a task, or a message from another Claude Code session on this machine, is acted on without asking.";
const RESTART = 'Switching restarts the session, which resumes the same conversation.';
const RESTART_CHANGE = 'Changing them restarts the session, which resumes the same conversation.';
const RESTART_LABEL = 'Restart session';

/** Why Yolo can't be picked, or null when it can (or it isn't known yet). */
export function bypassUnavailableReason(bypass: BypassAvailability | null): string | null {
  if (!bypass || bypass.available) return null;
  if (bypass.reason === 'disabled') {
    return bypass.managed
      ? "Your organization's Claude Code settings turn Yolo off (permissions.disableBypassPermissionsMode)."
      : 'A Claude Code settings file turns Yolo off (permissions.disableBypassPermissionsMode).';
  }
  return 'Claude Code needs its bypass warning accepted once: run claude --dangerously-skip-permissions in a terminal and accept it.';
}

/** The question a restart asks, per setting, of `subject` (`SESSION_SUBJECT`). */
function restartTitle(change: SessionSettingChange, subject: string): string {
  switch (change.setting) {
    case 'permissionMode':
      return `Switch ${subject} to ${MODE_LABELS[change.to]}?`;
    case 'model':
      return `Switch ${subject} to ${MODEL_LABELS[change.to]}?`;
    case 'dashAccess':
      return change.to ? 'Turn on Dash access?' : 'Turn off Dash access?';
    case 'extraArgs':
      return change.to?.trim()
        ? 'Restart with these extra arguments?'
        : 'Drop the extra arguments?';
    case 'effort':
      return change.to
        ? `Switch ${subject} to ${EFFORT_LABELS[change.to]} effort?`
        : `Switch ${subject} to Settings' effort?`;
    case 'addDirs':
      return normalizeAddDirs(change.to).length > 0
        ? 'Restart with these folders?'
        : 'Drop the added folders?';
    case 'env':
      return Object.keys(change.to).length > 0
        ? 'Restart with these environment variables?'
        : 'Drop the environment variables?';
    case 'denyInsteadOfPrompting':
      return change.to ? 'Deny instead of prompting?' : 'Prompt again?';
  }
}

export function planSessionSettingChange(opts: {
  task: SessionSettingsOf;
  change: SessionSettingChange;
  /** A live session or a parked job, either of which holds the old flags. */
  hasSession: boolean;
  /** Only read for a switch to bypassPermissions. */
  bypass: BypassAvailability | null;
}): SessionSettingPlan {
  const { task, change, hasSession } = opts;
  if (isUnchanged(task, change)) return { kind: 'none' };
  const orchestrator = isOrchestratorTask(task);
  const subject = SESSION_SUBJECT[orchestrator ? 'orchestrator' : 'task'];
  if (change.setting === 'permissionMode' && change.to === 'bypassPermissions') {
    const reason = bypassUnavailableReason(opts.bypass);
    if (reason) return { kind: 'blocked', reason };
    const risk = orchestrator ? ORCHESTRATOR_BYPASS_RISK : BYPASS_RISK;
    return {
      kind: 'apply',
      restart: hasSession,
      confirm: {
        title: `Switch ${subject} to Yolo?`,
        message: hasSession ? `${risk} ${RESTART}` : risk,
        confirmLabel: hasSession ? 'Restart in Yolo' : 'Switch to Yolo',
      },
    };
  }
  if (!hasSession) return { kind: 'apply', restart: false, confirm: null };
  return {
    kind: 'apply',
    restart: true,
    confirm: {
      title: restartTitle(change, subject),
      message:
        change.setting === 'extraArgs' || change.setting === 'addDirs' || change.setting === 'env'
          ? RESTART_CHANGE
          : RESTART,
      confirmLabel: RESTART_LABEL,
    },
  };
}

/**
 * A line for the mode the session reports when it isn't the task's: cycled
 * with Shift+Tab, or fallen back from a bypass a setting refused.
 */
export function sessionModeNote(
  taskMode: PermissionMode,
  sessionMode: SessionPermissionMode | undefined,
): string | undefined {
  if (!sessionMode || sessionMode === taskMode) return undefined;
  return `The session is in ${MODE_LABELS[sessionMode]} now.`;
}

/**
 * Whether the model the status line reports (`model.display_name`) isn't the
 * task's. A task on the user's default names no family, so nothing is a mismatch.
 */
export function liveModelDiffers(
  taskModel: TaskModel,
  liveModel: string | null | undefined,
): boolean {
  if (!liveModel || taskModel === 'default') return false;
  return !liveModel.toLowerCase().includes(taskModel);
}

/** A line for the model the session runs when it isn't the task's. */
export function sessionModelNote(
  taskModel: TaskModel,
  liveModel: string | null | undefined,
): string | undefined {
  return liveModelDiffers(taskModel, liveModel) ? `The session is on ${liveModel} now.` : undefined;
}
