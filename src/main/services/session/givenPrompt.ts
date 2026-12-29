import { caught, ExpectedError } from '@shared/caught';
import type { StoredTask } from '@shared/types';
import { promptRecord } from '@main/claudeContract/transcript';
import { runsBuiltinCommand } from '@main/claudeContract/builtinCommands';
import { databaseService } from '@main/db';
import { findSessionConversation, keyOf, type ClaudeJob } from '@main/services/claude';
import { IpcError } from '@main/utils/errors';
import { toastRenderer } from '@main/utils/toast';
import { supervisorService } from './SupervisorService';
import type { JobLaunch } from './supervisorSession';

/*
 * A task's prompt from when it is given until its session has read it. It is on
 * the task's row (`pending_prompt`, and since when) while no job has it, then in the state of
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
  /** When its job was made (epoch ms); null where that isn't said. */
  at: number | null;
}

/** An earlier prompt that a restart didn't send on, and why. */
export interface PromptNotSent {
  why: 'dropped' | 'unsure';
  /** That in words, for whoever asked for the start. */
  message: string;
  text: string;
}

const NOT_SENT: Record<PromptNotSent['why'], string> = {
  dropped: "Claude hadn't read the task's earlier prompt yet: --fresh dropped it",
  unsure:
    "Dash can't tell whether Claude read the task's earlier prompt, so it wasn't sent again: look at `dashctl tasks output`, and send it with `dashctl tasks message` if it is missing",
};

export const leftOut = (why: PromptNotSent['why'], text: string): PromptNotSent => ({
  why,
  message: NOT_SENT[why],
  text,
});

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
  const { text, at } = prompt;
  if (conversation.exists === 'unknown') return { text, fate: 'unsure', comesBack, at };
  const isRead =
    conversation.exists === 'yes'
      ? await isInTranscript(conversation.file, prompt)
      : // Its transcript is gone since.
        databaseService.getSessionTokens(task.id, sessionId) !== 0;
  if (isRead) return { text, fate: 'read', comesBack, at };
  const isUnread = isRead === false && !runsBuiltinCommand(text);
  return { text, fate: isUnread ? 'unread' : 'unsure', comesBack, at };
}

/** Null where the transcript can't say. */
async function isInTranscript(
  file: string,
  { text, at }: NonNullable<JobLaunch['prompt']>,
): Promise<boolean | null> {
  if (at === null) return null;
  try {
    const record = await promptRecord(file, { text, since: at });
    return record === 'unsure' ? null : record === 'read';
  } catch (err) {
    caught('givenPrompt.transcript', err, `${file} was not read`);
    return null;
  }
}

/** Two prompts as one message, the first first; the second not again where it is there already. */
function joined(first: string | null, second: string | null): string | null {
  if (first === null || second === null) return first ?? second;
  return first === second || first.endsWith(`\n\n${second}`) ? first : `${first}\n\n${second}`;
}

/** What waits for the task's next dispatch once `prompt`, given to it before all that, waits again. */
export const waitingWith = (prompt: string, taskId: string): string =>
  joined(prompt, databaseService.getPendingPrompt(taskId))!;

/** Have the task's next dispatch submit `prompt` too, after what already waits for it. */
export function addPendingPrompt(taskId: string, prompt: string): void {
  const waiting = databaseService.getPendingPrompt(taskId);
  const all = joined(waiting, prompt)!;
  // Given again it waits from the first time on: a job made between the two has it.
  if (all !== waiting) databaseService.setPendingPrompt(taskId, all);
}

/** Have it submit `prompt` alone; returns what waited and is dropped, if anything else. */
export function replacePendingPrompt(taskId: string, prompt: string): string | null {
  const waiting = databaseService.getPendingPrompt(taskId);
  databaseService.setPendingPrompt(taskId, prompt);
  return waiting === prompt ? null : waiting;
}

const isCommand = (prompt: string) => /^\s*\/[\w:-]+(?=\s|$)/.test(prompt);

/** Refuses a prompt beside a waiting one where either is a command: Claude Code runs one only as a message of its own. */
export class PromptWaitsError extends IpcError {
  constructor(name: string) {
    super(
      `Claude hasn't read ${name}'s earlier prompt yet, and a command can't go in one message with another prompt, so nothing was restarted. Wait until Claude has read it, drop it with \`dashctl tasks drop-prompt\` where no session has it yet, or give --fresh, which drops it.`,
      'CONFLICT',
    );
    this.name = 'PromptWaitsError';
  }
}

/** Throws PromptWaitsError where `prompt` can't go along with `waiting`. */
export function assertGoTogether(name: string, waiting: string | null, prompt: string): void {
  if (waiting === null || joined(waiting, prompt) === waiting) return;
  if (isCommand(waiting) || isCommand(prompt)) throw new PromptWaitsError(name);
}

/** Those already told of, each by its job and when that was made: a resumed session's jobs share an id. */
const told = new Set<string>();

/**
 * Tell the person, once, of a prompt that goes nowhere as Dash can't tell whether
 * Claude read it; null for any other, or one told of before.
 */
export function tellUnsure(
  task: { id: string; name: string },
  job: ClaudeJob,
  given: GivenPrompt | null,
): PromptNotSent | null {
  const key = `${keyOf(job)}\0${given?.at ?? given?.text}`;
  if (given?.fate !== 'unsure' || told.has(key)) return null;
  told.add(key);
  const description =
    "Dash can't tell, so it didn't send it again. Send it yourself if it is missing.";
  toastRenderer({
    kind: 'warning',
    lasting: true,
    title: `Claude may not have read ${task.name}'s last prompt`,
    description,
    whole: `${description}\n\n${given.text}`,
    key: `prompt-unsure:${key}`,
  });
  return leftOut('unsure', given.text);
}

/** A start's failure, with what became of the task's prompts: whoever asked would send them again, or never know. */
export function withPromptsTold(
  taskId: string,
  err: unknown,
  notSent: PromptNotSent | null,
): unknown {
  const isKept = databaseService.getPendingPrompt(taskId) !== null;
  const lines = [
    isKept &&
      "Its prompt is kept and goes with the task's next start: don't send it again. `dashctl tasks drop-prompt` drops it.",
    notSent && `${notSent.message}. It was:\n${notSent.text}`,
  ].filter(Boolean);
  if (lines.length === 0) return err;
  const message = [err instanceof Error ? err.message : String(err), ...lines].join('\n');
  return err instanceof IpcError
    ? new IpcError(message, err.code, { link: err.link, data: err.data, cause: err })
    : new ExpectedError(message, { cause: err });
}
