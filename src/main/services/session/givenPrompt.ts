import { caught } from '@shared/caught';
import type { StoredTask } from '@shared/types';
import { promptRecord } from '@main/claudeContract/transcript';
import { runsBuiltinCommand } from '@main/claudeContract/builtinCommands';
import { databaseService } from '@main/db';
import { findSessionConversation, type ClaudeJob } from '@main/services/claude';
import { toastRenderer } from '@main/utils/toast';
import { supervisorService } from './SupervisorService';
import type { JobLaunch } from './supervisorSession';

/*
 * A task's prompt from when it is given until its session has read it. It is on
 * the task's row (`pending_prompt`) while no job has it, then in the state of
 * the job dispatched with it, and back on the row when that job goes first.
 */

/** The prompt a job was dispatched with. */
export interface GivenPrompt {
  text: string;
  /** Whether its session has read it; `unsure` where nothing on disk can tell. */
  fate: 'read' | 'unread' | 'unsure';
  /**
   * Claude Code submits it by itself when the job is woken or respawned: only in
   * a session without a conversation, any other begins without it (seen live, 2.1.358).
   */
  comesBack: boolean;
}

/** An earlier prompt that a restart didn't send on, and why. */
export interface PromptNotSent {
  why: 'dropped' | 'unsure';
  text: string;
}

/** Null for a job without one, or one that has gone on to another session than its own: a /clear comes after it. */
export async function givenPrompt(
  task: StoredTask,
  job: ClaudeJob,
  sessionId: string | null,
): Promise<GivenPrompt | null> {
  const prompt = (await supervisorService.launchOf(job))?.prompt;
  if (!prompt || prompt.sessionId !== sessionId) return null;
  const conversation = findSessionConversation(task, sessionId);
  const comesBack = conversation.exists === 'no';
  const { text } = prompt;
  if (conversation.exists === 'unknown') return { text, fate: 'unsure', comesBack };
  const isRead =
    conversation.exists === 'yes'
      ? await isInTranscript(conversation.file, prompt)
      : // Its transcript is gone since.
        databaseService.getSessionTokens(task.id, sessionId) !== 0;
  if (isRead) return { text, fate: 'read', comesBack };
  const isUnread = isRead === false && !runsBuiltinCommand(text);
  return { text, fate: isUnread ? 'unread' : 'unsure', comesBack };
}

/** Null where the transcript can't say. */
async function isInTranscript(
  file: string,
  { text, at }: NonNullable<JobLaunch['prompt']>,
): Promise<boolean | null> {
  if (at === null) return null;
  try {
    const record = await promptRecord(file, { text, since: at });
    return record === 'queued' ? null : record === 'read';
  } catch (err) {
    caught('givenPrompt.transcript', err, `${file} was not read`);
    return null;
  }
}

/** Have the task's next dispatch submit `prompt` too, after what already waits for it: one message. */
export function addPendingPrompt(taskId: string, prompt: string): void {
  const waiting = databaseService.getPendingPrompt(taskId);
  databaseService.setPendingPrompt(taskId, waiting === null ? prompt : `${waiting}\n\n${prompt}`);
}

/** Have it submit `prompt` alone; returns what waited, which is dropped. */
export function replacePendingPrompt(taskId: string, prompt: string): string | null {
  const waiting = databaseService.getPendingPrompt(taskId);
  databaseService.setPendingPrompt(taskId, prompt);
  return waiting;
}

/** Tell the person of a prompt that goes nowhere as Dash can't tell whether Claude read it. */
export function tellPromptUnsure(task: { id: string; name: string }, prompt: string): void {
  const description =
    "Dash can't tell, so it didn't send it again. Send it yourself if it is missing.";
  toastRenderer({
    kind: 'warning',
    lasting: true,
    title: `Claude may not have read ${task.name}'s last prompt`,
    description,
    whole: `${description}\n\n${prompt}`,
    key: `prompt-unsure:${task.id}`,
  });
}
