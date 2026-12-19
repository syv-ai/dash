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

/** A task's session reachable through remote control, at its claude.ai link. */
export interface RemoteControlState {
  url: string;
}
