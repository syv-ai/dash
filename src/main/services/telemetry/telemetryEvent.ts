/** Every event Dash sends (docs/telemetry.md); `$exception` goes through `captureException`. */
export const TELEMETRY_EVENTS = [
  // App lifecycle
  'app_started',
  'app_closed',
  'app_session',
  'daily_active_user',
  'usage_snapshot',

  // Projects
  'project_added',
  'project_deleted',
  'project_archived',
  'project_restored',

  // Tasks
  'task_created',
  'task_deleted',
  'task_archived',
  'task_restored',

  // Features
  'worktree_created',
  'worktree_created_existing_branch',
  'worktree_removed',
  'terminal_started',
  'session_adopted',

  // Sessions and turns (docs/telemetry.md)
  'session_started',
  'session_woken',
  'session_reloaded',
  'session_slept',
  'session_restarted',
  'turn_completed',
  'turn_failed',
  'wait_ended',
  'first_turn_started',

  // Review and editor
  'review_mode_entered',
  'review_mode_exited',
  'pr_review_submitted',
  'file_opened',

  // Task outcomes (renderer, from PR polling)
  'pr_opened',
  'branch_merged',

  // Claude Code updates
  'claude_update_detected',
  'claude_update_restart_requested',

  // Setup
  'claude_cli_missing',

  // Dash's own updates (AutoUpdateService)
  'app_update_available',
  'app_update_downloaded',
  'app_update_installed',
  'app_update_failed',

  // Feature use
  'project_switched',
  'sidebar_mode_changed',
  'terminal_drawer_opened',
  'task_finder_opened',
  'dashctl_called',
  'lsp_failed',

  // System health (SystemHealthService; the action from the renderer)
  'memory_warning_shown',
  'memory_warning_acted',

  // New PR review comments (renderer)
  'review_comments_offered',
  'review_comments_sent',

  // Git left its utility process for main (GitHost)
  'git_host_abandoned',

  // Errors
  'ipc_failed',

  // What ends without an error (processEvents, TelemetryService's run marker)
  'process_gone',
  'app_ended_uncleanly',

  // Claude Code behaving differently than Dash expects (claudeContract/)
  'claude_contract_drift',
] as const;

export type TelemetryEventName = (typeof TELEMETRY_EVENTS)[number];

const EVENT_NAMES: ReadonlySet<string> = new Set(TELEMETRY_EVENTS);

/** A name from outside the type system (the renderer's, over IPC) that is on the list. */
export function isTelemetryEventName(name: string): name is TelemetryEventName {
  return EVENT_NAMES.has(name);
}

/** One analytics event, shape only (docs/telemetry.md). */
export interface TelemetryEvent {
  event: TelemetryEventName;
  properties: Record<string, string | number | boolean>;
}

/** A launch on another version than the last one (the update took). */
export function installedUpdate(
  lastVersion: string | undefined,
  currentVersion: string,
): TelemetryEvent | null {
  if (!lastVersion || lastVersion === currentVersion) return null;
  return {
    event: 'app_update_installed',
    properties: { from_version: lastVersion, to_version: currentVersion },
  };
}
