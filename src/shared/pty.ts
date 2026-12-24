export interface TerminalSnapshot {
  version: 1;
  createdAt: string;
  cols: number;
  rows: number;
  data: string;
}

/** Why the renderer puts a task's session to sleep (`session_slept.reason`):
 *  a person's "Put to sleep" or "Sleep idle tasks", or the auto-sleep setting. */
export type RendererSleepReason = 'manual' | 'auto_sleep';

/** Remote control for a task that has a link or whose person wants it on. */
export interface RemoteControlState {
  /** The session's claude.ai link; null while it is wanted but not connected. */
  url: string | null;
  /** Dash just asked the session for a link: it can't be turned off until that comes, or doesn't. */
  connecting?: true;
}

/** Remote control went off, didn't come back, or came back unasked. */
export interface RemoteControlNotice {
  taskId: string;
  projectId: string;
  title: string;
  description: string;
}
