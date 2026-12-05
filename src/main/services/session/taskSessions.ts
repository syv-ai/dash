import { DatabaseService } from '@main/db';

/** Each pair recorded this run and the transcript path it has, so a hook per turn costs no write. */
const noted = new Map<string, string | undefined>();

/**
 * Record a session as one of the task's (schema.taskSessions), and where its
 * transcript is when the caller knows. Never throws into its caller.
 */
export function noteTaskSession(taskId: string, sessionId: string, transcriptPath?: string): void {
  const key = `${taskId}\0${sessionId}`;
  if (noted.has(key) && (transcriptPath === undefined || noted.get(key) === transcriptPath)) return;
  try {
    DatabaseService.noteTaskSession(taskId, sessionId, transcriptPath);
    noted.set(key, transcriptPath ?? noted.get(key));
  } catch (err) {
    console.warn('[taskSessions] recording the session failed:', err);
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
