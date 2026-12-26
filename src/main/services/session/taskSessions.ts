import { caught } from '@shared/caught';
import { databaseService } from '@main/db';
import { tokenStatsService } from '@main/services/claude';

/** Each pair recorded this run and the transcript path it has, so a hook per turn costs no write. */
const noted = new Map<string, string | undefined>();

const listeners = new Set<(taskId: string) => void>();

/** Calls `listener` with a task that got a session, or whose session's transcript moved; returns its stop. */
export function onTaskSessionNoted(listener: (taskId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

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
    noted.set(key, transcriptPath ?? noted.get(key));
    if (!isNew) return;
    void tokenStatsService.recomputeForTask(taskId);
    for (const listener of listeners) listener(taskId);
  } catch (err) {
    caught('taskSessions.record', err, 'a session was not recorded');
  }
}

/**
 * Set the task's job and current session (DatabaseService.setTaskSession);
 * a session new to the task has its token total read again.
 */
export function setTaskSession(
  taskId: string,
  session: { jobId: string | null; sessionId: string | null; promptSent?: boolean },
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
