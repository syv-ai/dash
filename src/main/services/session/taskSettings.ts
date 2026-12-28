import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import type { SessionSettings } from './supervisorSession';

/**
 * Bump when what Dash writes to a task's settings file changes in a way a
 * running session must take, such as a new hook: Claude Code reads the file
 * only as a job starts, so a job on an older generation is restarted in place
 * at its next idle moment (sessionRollover.ts).
 * Windows is one behind: Dash has no process list there to read a session's tag from, so
 * nothing is worth a restart. The next bump is 7 for all.
 */
export const TASK_SETTINGS_GENERATION = process.platform === 'win32' ? 5 : 6;

/**
 * The same for a session shown as a conversation, which gets Dash's mod besides
 * (conversation's liveMod): bumped for what only those must take, and with the other.
 */
const CONVERSATION_SETTINGS_GENERATION = 8;

/**
 * The generation as recorded for a task whose job started on it: negative for a
 * session shown as a conversation, which starts in another mode, so changing
 * between the two brings a job over as a newer generation does.
 */
export const settingsGeneration = (asConversation: boolean): number =>
  asConversation ? -CONVERSATION_SETTINGS_GENERATION : TASK_SETTINGS_GENERATION;

/** Whether a job recorded at `generation` runs on what its settings file now holds. */
export const isCurrentGeneration = (generation: number, asConversation: boolean): boolean =>
  asConversation
    ? -generation >= CONVERSATION_SETTINGS_GENERATION
    : generation >= TASK_SETTINGS_GENERATION;

/** `<userData>/task-settings/<taskId>.json`: each task's `--settings` file. */
export function taskSettingsPath(taskId: string): string {
  return path.join(app.getPath('userData'), 'task-settings', `${taskId}.json`);
}

/**
 * Write the task's settings file and return its path. 0600, since `env`
 * carries the user's env vars. Rewritten on every session start, because the
 * supervisor re-reads it on each respawn of the job.
 */
export function writeTaskSettings(taskId: string, settings: SessionSettings): string {
  const file = taskSettingsPath(taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, JSON.stringify(settings, null, 2), { mode: 0o600 });
  return file;
}

export function removeTaskSettings(taskId: string): void {
  fs.rmSync(taskSettingsPath(taskId), { force: true });
}
