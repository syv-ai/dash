import type { ContextUsage } from '@shared/statusLine';
import type { SessionPermissionMode } from '@shared/types';
import type { TaskEffort } from '@shared/effort';
import type { RemoteControlStatus } from '@main/services/session';

/* tasks.ts builds a task's view, taskWatch.ts streams it. */

/** The task state the API reports. */
export type TaskApiState = 'idle' | 'working' | 'waiting' | 'error' | 'stopped' | 'needs-trust';

/** The context as the API tells it, without the request's parts, which are for the app's tooltip. */
export interface TaskContextView extends Omit<ContextUsage, 'lastRequest' | 'window'> {
  /** The auto-compact window, where `percentage` is measured against one. */
  compactWindow?: number;
}

export function contextView({ used, total, percentage, window }: ContextUsage): TaskContextView {
  return {
    used,
    total,
    percentage,
    ...(window && window !== total ? { compactWindow: window } : {}),
  };
}

export interface TaskView {
  id: string;
  projectId: string;
  name: string;
  branch: string;
  path: string;
  state: TaskApiState;
  detail?: string;
  /** The main task it is under; null at the top level. */
  parentTaskId: string | null;
  /** The task that created it; null for a person's. */
  createdByTaskId: string | null;
  dashAccess: boolean;
  archived: boolean;
  createdAt: string;
  /** Where SendMessage reaches the live session (`uds:<socket>`); null when it is not running. */
  messageAddress: string | null;
  /** `needs-approval`: the task runs in bypassPermissions, so a message from a
   *  session that prompts waits for a person to deliver it in Dash. */
  messaging: 'direct' | 'needs-approval';
  /** How the session launches (tasks.configure changes the first three). */
  effort: TaskEffort | null;
  addDirs: string[];
  extraArgs: string | null;
  agent: string | null;
  /** The env vars' names; their values are secrets, so they never leave Dash. */
  envNames: string[];
  /** Those whose value a session start couldn't decrypt: a person enters them again. */
  envUnreadable: string[];
  denyInsteadOfPrompting: boolean;
  /** A prompt no session has been given yet, which goes with the task's next start; null for none. */
  pendingPrompt: string | null;
  remoteControl: RemoteControlStatus;
  /** No agent can archive or delete it; a person can, in Dash. */
  protected: boolean;
  /** The tool call at work, or the one a wait asks about: its name, Dash's
   *  label and its input cut short (the command, path, URL…). */
  tool: { name: string; label: string; input?: string } | null;
  /** The mode the session reports (Shift+Tab can change it); null before its first hook. */
  permissionMode: SessionPermissionMode | null;
  /** The session's last hook, ISO; null when none since Dash started. */
  lastActiveAt: string | null;
  /** When the current wait began, ISO; null unless waiting. */
  waitingSince: string | null;
  /** The context window, from the session's status line; null until it reports. */
  context: TaskContextView | null;
  /** The current session's cost so far (status line), USD; null until it reports. */
  costUsd: number | null;
  /** All the task's sessions, from their transcripts. */
  totalTokens: number;
  totalCostUsd: number;
}
