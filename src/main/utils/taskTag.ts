/**
 * The mark on everything a task's session starts: one environment variable, which every process
 * below it inherits, also one that outlives the command that started it. Pure (no electron, no
 * path aliases).
 */
import { createHash } from 'crypto';

export const TASK_TAG = 'DASH_TASK';

/** This Dash, by its data folder: another one can hold a copy of the same tasks, and one started
 *  inside a task inherits that task's tag. */
export function dashTagId(userData: string): string {
  return createHash('sha256').update(userData).digest('hex').slice(0, 12);
}

export function taskTag(userData: string, taskId: string): string {
  return `${dashTagId(userData)}.${taskId}`;
}

/** The task a tag names, deleted or not; null for a tag of another Dash's. */
export function taskOfTag(userData: string, tag: string): string | null {
  const own = `${dashTagId(userData)}.`;
  return tag.length > own.length && tag.startsWith(own) ? tag.slice(own.length) : null;
}
