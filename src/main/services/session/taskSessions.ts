import * as fs from 'fs';
import { caught } from '@shared/caught';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { latestTaskSession, sessionTranscriptPath, tokenStatsService } from '@main/services/claude';
import { activityMonitor } from './ActivityMonitor';

/** Each pair recorded this run and the transcript path it has, so a hook per turn costs no write. */
const noted = new Map<string, string | undefined>();

/**
 * Record a session as one of the task's (schema.taskSessions), and where its
 * transcript is when the caller knows; a session or path new to the task has
 * its token total read again, as its turns may have ended unseen by any hook.
 * Never throws into its caller.
 */
export function noteTaskSession(taskId: string, sessionId: string, transcriptPath?: string): void {
  const key = `${taskId}\0${sessionId}`;
  if (noted.has(key) && (transcriptPath === undefined || noted.get(key) === transcriptPath)) return;
  try {
    const isNew = databaseService.noteTaskSession(taskId, sessionId, transcriptPath);
    if (isNew) void tokenStatsService.recomputeForTask(taskId);
    // While a copy is owed every hook asks again, to see its transcript once it is there.
    if (owedCopy(taskId) === null) noted.set(key, transcriptPath ?? noted.get(key));
  } catch (err) {
    caught('taskSessions.record', err, 'a session was not recorded');
  }
}

/**
 * The session the task's next dispatch copies the conversation of; null when it
 * is owed no copy. It is until a session of its own has a transcript, which
 * comes with the first message: `--resume` of one without fails the job
 * (verified live, 2.1.358), so a copy nobody wrote to is made again. Once Dash
 * has seen that transcript none is owed any more, even when it is gone later:
 * the task never takes on the other's conversation as that is by then.
 */
export function owedCopy(taskId: string): string | null {
  const from = databaseService.getOwedCopy(taskId);
  const task = from ? databaseService.getTask(taskId) : undefined;
  if (!task) return null;
  if (!latestTaskSession(task, databaseService.getTaskSessions(taskId))) return from;
  databaseService.settleCopy(taskId);
  return null;
}

/**
 * Whether the task has a conversation to lose: one it was to start as a copy
 * of, a turn under way, or a transcript, which comes with a session's first
 * message. A session nobody has written to is none.
 */
export function hasConversation(task: StoredTask): boolean {
  if (owedCopy(task.id) !== null) return true;
  if (activityMonitor.isTurnRunning(task.id)) return true;
  const transcript = sessionTranscriptPath(task);
  return transcript !== null && fs.existsSync(transcript);
}

/**
 * Set the task's job and current session (DatabaseService.setTaskSession);
 * a session new to the task has its token total read again.
 */
export function setTaskSession(
  taskId: string,
  session: NonNullable<Parameters<typeof databaseService.setTaskSession>[1]>,
): void {
  if (databaseService.setTaskSession(taskId, session)) {
    void tokenStatsService.recomputeForTask(taskId);
  }
}

/**
 * Record the session a hook or statusLine payload names (`session_id` and
 * `transcript_path`, on every one): a /clear or a fresh restart starts a new
 * session, and entering another worktree moves its transcript.
 */
export function noteHookSession(taskId: string, payload: Record<string, unknown>): void {
  const { session_id: sessionId, transcript_path: transcriptPath } = payload;
  if (typeof sessionId !== 'string' || !sessionId) return;
  noteTaskSession(
    taskId,
    sessionId,
    typeof transcriptPath === 'string' && transcriptPath ? transcriptPath : undefined,
  );
}
