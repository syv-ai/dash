/** Where a "restart sessions on the new Claude Code" request stands. */
export type ClaudeUpdateRestart =
  | { phase: 'none' }
  /** "Restart when done": waiting for these tasks (working or asking) to finish. */
  | { phase: 'waiting'; activeTaskIds: string[] }
  | { phase: 'restarting'; done: number; total: number };

/**
 * A newer Claude Code than some live task sessions run. Broadcast whole on
 * `claudeUpdate:state`.
 */
export interface ClaudeUpdateState {
  /** `claude --version`'s number ("2.1.333"), or null before the probe answers. */
  installedVersion: string | null;
  /** Live task sessions on an older version than `installedVersion`. */
  outdated: { taskId: string; version: string }[];
  restart: ClaudeUpdateRestart;
}

export type ClaudeUpdateMode = 'now' | 'whenDone';
