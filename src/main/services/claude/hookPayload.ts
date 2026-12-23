import { isSessionPermissionMode, type SessionPermissionMode } from '@shared/types';
import { STOP_FAILURE_ERRORS, type ActivityError } from '@shared/activity';
import type { NotificationType } from '@main/claudeContract/hookSchemas';

/**
 * Why a StopFailure ended the turn: `error` (a value newer than Dash is
 * `unknown`), with the error text only for an unknown one.
 */
export function stopFailureError(payload: Record<string, unknown>): ActivityError {
  const type = STOP_FAILURE_ERRORS.find((e) => e === payload.error) ?? 'unknown';
  if (type !== 'unknown') return { type };
  const text = stopFailureText(payload);
  return text ? { type, message: text } : { type };
}

/** The error text a StopFailure shows: `last_assistant_message`, else `error_details`. */
export function stopFailureText(payload: Record<string, unknown>): string | undefined {
  const { error_details: details, last_assistant_message: rendered } = payload;
  return [rendered, details].find((t): t is string => typeof t === 'string' && t !== '');
}

/**
 * What each Notification `notification_type` Dash registers means for the
 * task (the types are listed at code.claude.com/docs/en/hooks):
 * `needs` it waits on the user, `answered` a wait ended and the work goes
 * on, `idle` it has sat at the prompt for a minute, `resumed` Claude Code
 * continued it on its own after a usage limit (auto-resume), `noted` nothing
 * for the task: registered only for the limit evidence log. Types missing
 * here are about other sessions (agent view) or ask nothing of the user.
 *
 * The quota types (2.1.234+): `_fired` resumes the task; `_stale` (the reset
 * passed while the computer slept) waits on Enter; `_disabled` (Claude Code
 * stopped waiting: auto-continue off, a reset over a day away, the limit hit
 * again) leaves the task red with its error, the limit already announced.
 */
export const WAIT_NOTIFICATIONS: Readonly<
  Partial<Record<NotificationType, 'needs' | 'answered' | 'idle' | 'resumed' | 'noted'>>
> = {
  permission_prompt: 'needs',
  elicitation_dialog: 'needs',
  elicitation_url_dialog: 'needs',
  quota_auto_resume_stale: 'needs',
  elicitation_response: 'answered',
  elicitation_complete: 'answered',
  idle_prompt: 'idle',
  quota_auto_resume_fired: 'resumed',
  quota_auto_resume_disabled: 'noted',
};

/**
 * Notifications that say the account's usage limit is over: auto-resume
 * fired (the limit reset, or usage came back), or the reset passed while the
 * computer slept (`_stale`, which then waits on Enter).
 */
export const LIMIT_OVER_NOTIFICATIONS: ReadonlySet<NotificationType> = new Set([
  'quota_auto_resume_fired',
  'quota_auto_resume_stale',
]);

/** What a wait on the user waits for, for analytics (`wait_ended.kind`). */
export type WaitKind = 'permission' | 'question' | 'elicitation' | 'quota';

/** The wait kind of each `needs` notification in WAIT_NOTIFICATIONS. */
export const NOTIFICATION_WAIT_KINDS: Readonly<Partial<Record<NotificationType, WaitKind>>> = {
  permission_prompt: 'permission',
  elicitation_dialog: 'elicitation',
  elicitation_url_dialog: 'elicitation',
  quota_auto_resume_stale: 'quota',
};

/**
 * True for a hook fired inside a subagent: Claude Code sets `agent_id` only
 * there. A subagent's tool calls are not the task's own turn, so they don't
 * drive the main turn's state or tool label; SubagentStart/SubagentStop
 * track the subagents themselves.
 */
export function isSubagentHook(payload: Record<string, unknown>): boolean {
  return hookAgentId(payload) !== undefined;
}

/**
 * The MCP server an elicitation notification names in its message, as in
 * `Elicitation response for server "probe": accept` (live, 2.1.354). The
 * message is display text, so a change there reads as naming none.
 */
export function notifiedServer(message: string | undefined): string | undefined {
  return message?.match(/\bserver "([^"]+)"/)?.[1];
}

/** The subagent a hook fired inside (`agent_id`), or undefined for the main turn's own. */
export function hookAgentId(payload: Record<string, unknown>): string | undefined {
  const id = payload.agent_id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * The turn a hook fired in (`prompt_id`), or undefined when it names none (an
 * older Claude Code). A subagent's hooks name the turn that launched it.
 */
export function hookTurnId(payload: Record<string, unknown>): string | undefined {
  const id = payload.prompt_id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * The session's permission mode from a hook payload (`permission_mode`, a
 * common input field), or undefined. A subagent's hooks are skipped: its
 * frontmatter can give it a mode of its own, which isn't the session's.
 */
export function sessionPermissionMode(
  payload: Record<string, unknown>,
): SessionPermissionMode | undefined {
  if (isSubagentHook(payload)) return undefined;
  const mode = payload.permission_mode;
  return isSessionPermissionMode(mode) ? mode : undefined;
}

/**
 * The background subagents a Stop or SubagentStop hook lists as running
 * (`background_tasks`, Claude Code 2.1.145+), or undefined when the payload
 * has no list. Shells, monitors and other background work don't count: a
 * dev server left running isn't the agent working.
 */
export function runningSubagentIds(payload: Record<string, unknown>): string[] | undefined {
  const tasks = payload.background_tasks;
  if (!Array.isArray(tasks)) return undefined;
  return tasks.flatMap((t: unknown) => {
    const task = t as Record<string, unknown> | null;
    return task?.type === 'subagent' && task.status === 'running' && typeof task.id === 'string'
      ? [task.id]
      : [];
  });
}

/**
 * The subagent a SubagentStart/SubagentStop hook is about. Claude Code's own
 * internal agents (prompt suggestions, `/btw`) fire SubagentStop with an
 * empty `agent_type` in a session run without `--agent`; they aren't the
 * task's work, so they get no id.
 */
export function subagentId(payload: Record<string, unknown>): string | undefined {
  const { agent_id: id, agent_type: type } = payload;
  return typeof id === 'string' && id !== '' && typeof type === 'string' && type !== ''
    ? id
    : undefined;
}

/**
 * A turn Claude Code started itself with a background subagent's report
 * (UserPromptSubmit also fires for those), not a prompt the user typed.
 */
export function isSelfStartedPrompt(payload: Record<string, unknown>): boolean {
  return typeof payload.prompt === 'string' && payload.prompt.startsWith('<task-notification>');
}

/**
 * The subagents whose end a self-started prompt reports (`<task-id>`), stopped
 * by the user or done (live, 2.1.354). Empty for a prompt the user typed.
 */
export function reportedAgentIds(payload: Record<string, unknown>): string[] {
  const { prompt } = payload;
  if (typeof prompt !== 'string' || !isSelfStartedPrompt(payload)) return [];
  return [...prompt.matchAll(/^<task-id>([^<]+)<\/task-id>$/gm)].map((m) => m[1]!);
}
