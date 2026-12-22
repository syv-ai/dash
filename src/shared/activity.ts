import type { SessionPermissionMode } from './types';

/** `stopped`: the supervisor parked the session (idle timer, `claude stop`,
 *  machine restart); attaching resumes it. */
export type ActivityState = 'busy' | 'idle' | 'waiting' | 'error' | 'stopped';

/** Whether a task in this state isn't done: it works, or waits on the person to go on. */
export function isActive(state: ActivityState): boolean {
  return state === 'busy' || state === 'waiting';
}

/** Human-readable label for the current tool, derived from PreToolUse hook data. */
export interface ToolActivity {
  /** Raw tool name from Claude Code (e.g. "Bash", "Edit", "Grep", "Agent"). */
  toolName: string;
  /** Short human-readable description (e.g. "Running command", "Editing main.ts"). */
  label: string;
  /** What the call acts on, cut short: a Bash command, a file path, a URL,
   *  else its input as JSON (toolInputSummary). Absent when it had none. */
  input?: string;
}

/**
 * Why a turn ended on an API error: the `error` values Claude Code's
 * StopFailure hook documents (code.claude.com/docs/en/hooks), verbatim.
 */
export const STOP_FAILURE_ERRORS = [
  'rate_limit',
  'authentication_failed',
  'oauth_org_not_allowed',
  'account_on_hold',
  'billing_error',
  'invalid_request',
  'model_not_found',
  'server_error',
  'max_output_tokens',
  'cloud_credential_error',
  'unknown',
] as const;

type StopFailureError = (typeof STOP_FAILURE_ERRORS)[number];

export interface ActivityError {
  /** A StopFailure's error, or `supervisor` for a failed session row. */
  type: StopFailureError | 'supervisor';
  message?: string;
}

/** Rich activity info emitted to the renderer for each PTY. */
export interface ActivityInfo {
  state: ActivityState;
  /** Current tool being executed (set by PreToolUse, cleared by PostToolUse/Stop). */
  tool?: ToolActivity;
  /** Error details when state is 'error'. */
  error?: ActivityError;
  /** True while Claude Code is compacting context. */
  compacting?: boolean;
  /** What a `waiting` task waits for, or why a `stopped` one sleeps (not shown: sleeping tasks get no dot). */
  detail?: string;
  /** An `idle` the user brought about by interrupting the turn (Esc, Ctrl+C):
   *  seen by definition, so it isn't flagged unseen or chimed for. */
  interrupted?: true;
  /** The mode the session last reported (the main agent's hooks), when it has. */
  permissionMode?: SessionPermissionMode;
}
