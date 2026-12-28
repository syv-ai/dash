import { caught } from '@shared/caught';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import {
  DEFAULT_HOME,
  accountsService,
  appHome,
  homeAt,
  homeOf,
  latestConversation,
  sessionConversation,
  tokenStatsService,
  type ClaudeHome,
} from '@main/services/claude';
import { IpcError } from '@main/utils/errors';
import { activityMonitor } from './ActivityMonitor';

/** Each pair recorded this run and the transcript path it has, so a hook per turn costs no write. */
const noted = new Map<string, string | undefined>();

const listeners = new Set<(taskId: string) => void>();

/** Calls `listener` with a task that got a session, or whose session's transcript moved, to another account too; returns its stop. */
export function onTaskSessionNoted(listener: (taskId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const movedListeners = new Set<(projectId: string) => void>();

/** Calls `listener` with the project of a task whose current session became another; returns its stop. */
export function onTaskSessionMoved(listener: (projectId: string) => void): () => void {
  movedListeners.add(listener);
  return () => void movedListeners.delete(listener);
}

/** Its row names the session, so whoever lists the task reads it again. */
function tellMoved(task: StoredTask | undefined, sessionId: string | null): void {
  if (!task || task.sessionId === sessionId) return;
  for (const listener of movedListeners) listener(task.projectId);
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
    // While a copy is owed every hook asks again, to see its transcript once it is there.
    if (owedCopy(taskId) === null) noted.set(key, transcriptPath ?? noted.get(key));
    if (!isNew) return;
    void tokenStatsService.recomputeForTask(taskId);
    for (const listener of listeners) listener(taskId);
  } catch (err) {
    caught('taskSessions.record', err, 'a session was not recorded');
  }
}

/** Record the account a move has the task's conversation in (DatabaseService.placeConversation), and tell who reads it there. */
export function placeConversation(
  taskId: string,
  at: Parameters<typeof databaseService.placeConversation>[1],
): void {
  databaseService.placeConversation(taskId, at);
  // No hook tells of it: by the first one there, the path is on record already.
  for (const listener of listeners) listener(taskId);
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
  if (latestConversation(databaseService.getTaskSessions(taskId)).exists !== 'yes') return from;
  databaseService.settleCopy(taskId);
  return null;
}

/**
 * Tasks whose conversation this run moved to another account and whose session
 * there has sent no hook yet: Claude Code may be asking whether it goes on on
 * that account, before the session begins.
 */
const unheardSinceMove = new Set<string>();

/** Whether the task's session has yet to speak after a move; `set` as one starts, or didn't after all. */
export function setUnheardSinceMove(taskId: string, isUnheard: boolean): void {
  if (isUnheard) unheardSinceMove.add(taskId);
  else unheardSinceMove.delete(taskId);
}

export const isUnheardSinceMove = (taskId: string): boolean => unheardSinceMove.has(taskId);

/** Whether a turn of the task's runs, or waits on the person. What Claude Code asks before the session begins is none. */
export const isMidTurn = (taskId: string): boolean =>
  activityMonitor.isAtWork(taskId) &&
  !(isUnheardSinceMove(taskId) && activityMonitor.isWaiting(taskId));

/** Tasks whose next dispatch starts a new conversation, whatever sessions are recorded. */
const freshStarts = new Set<string>();

/** Have the task's next start begin a new conversation, or, once one has, no longer. */
export function setFreshStart(taskId: string, isFresh: boolean): void {
  if (isFresh) freshStarts.add(taskId);
  else freshStarts.delete(taskId);
}

export const isFreshStart = (taskId: string): boolean => freshStarts.has(taskId);

/**
 * A task that never spent a token has no conversation to lose, so one that
 * can't be told of is none: a folder Dash can't read holds up nobody who has
 * written nothing.
 */
const settled = <T extends 'yes' | 'no' | 'unknown'>(task: StoredTask, exists: T): T | 'no' =>
  exists === 'unknown' && task.totalTokens === 0 ? 'no' : exists;

/** Whether a restart of the task has `sessionId`'s conversation to resume. Refuses when that can't be told. */
export function hasConversation(task: StoredTask, sessionId?: string): boolean {
  const exists = settled(task, sessionConversation(task, sessionId));
  if (exists === 'unknown') throw new ConversationUnreadableError(homeOf(task));
  return exists === 'yes';
}

/** Whether a task has a conversation, and the account it is in; `unknown` while that one's folder can't be read. */
export type TaskConversation = { exists: 'yes' | 'unknown'; home: ClaudeHome } | { exists: 'no' };

/**
 * The conversation the task has to lose: one it was to start as a copy of, a
 * turn under way, or its session's transcript; without a session, the newest of
 * those recorded, unless a fresh start was asked for. A session nobody has
 * written to is none.
 */
export function taskConversation(task: StoredTask): TaskConversation {
  const home = homeOf(task);
  if (owedCopy(task.id) !== null || activityMonitor.isTurnRunning(task.id)) {
    return { exists: 'yes', home };
  }
  if (task.jobId || task.sessionId) {
    const exists = settled(task, sessionConversation(task));
    return exists === 'no' ? { exists } : { exists, home };
  }
  if (isFreshStart(task.id)) return { exists: 'no' };
  const latest = latestConversation(databaseService.getTaskSessions(task.id));
  return settled(task, latest.exists) === 'no' ? { exists: 'no' } : latest;
}

/**
 * Where the task's next job goes: to its conversation if it has one, as only
 * the person's own move takes that elsewhere, else where the levels say. Where its job is now
 * is `homeOf`'s to say, and one that runs stays there: no change of a level
 * ends a session. Between them these two answer for every account a task is
 * shown on, held to or started in.
 */
export function startHomeOf(taskOrId: string | StoredTask): ClaudeHome {
  if (accountsService.isOnlyDefault()) return DEFAULT_HOME;
  const task = typeof taskOrId === 'string' ? databaseService.getTask(taskOrId) : taskOrId;
  if (!task) return appHome();
  const conversation = taskConversation(task);
  if (conversation.exists !== 'no') return conversation.home;
  return homeAt({ scope: 'task', id: task.id });
}

/** Whether the task's session, one nobody wrote to, is in another account than its next job goes to. */
export const startsElsewhere = (task: StoredTask): boolean =>
  task.sessionHome !== null && startHomeOf(task).id !== homeOf(task).id;

/** What would end the task's session is refused: whether it has a conversation can't be told. */
export class ConversationUnreadableError extends IpcError {
  constructor(home: ClaudeHome) {
    const folder = accountsService.isOnlyDefault()
      ? "Claude Code's folder"
      : `${accountsService.nameOf(home.id)}'s folder`;
    super(
      `Dash can't read ${folder} now. The conversation is safe there: try again once the folder is back.`,
      'UNAVAILABLE',
    );
    this.name = 'ConversationUnreadableError';
  }
}

/**
 * Set the task's job and current session (DatabaseService.setTaskSession);
 * a session new to the task has its token total read again.
 */
export function setTaskSession(
  taskId: string,
  session: NonNullable<Parameters<typeof databaseService.setTaskSession>[1]>,
): void {
  const before = databaseService.getTask(taskId);
  if (databaseService.setTaskSession(taskId, session)) {
    void tokenStatsService.recomputeForTask(taskId);
  }
  tellMoved(before, session.sessionId);
}

/** Keep the task's session the one its job is in: /clear and /resume take it on to another. */
export function followSession(task: StoredTask, sessionId: string): void {
  if (task.sessionId === sessionId) return;
  if (databaseService.setTaskSessionId(task.id, sessionId)) {
    void tokenStatsService.recomputeForTask(task.id);
  }
  tellMoved(task, sessionId);
}

/**
 * Record the session a hook or statusLine payload names (`session_id` and
 * `transcript_path`, on every one): a /clear or a fresh restart starts a new
 * session, and entering another worktree moves its transcript.
 */
export function noteHookSession(taskId: string, payload: Record<string, unknown>): void {
  const { session_id: sessionId, transcript_path: transcriptPath } = payload;
  if (typeof sessionId !== 'string' || !sessionId) return;
  setUnheardSinceMove(taskId, false);
  noteTaskSession(
    taskId,
    sessionId,
    typeof transcriptPath === 'string' && transcriptPath ? transcriptPath : undefined,
  );
}
