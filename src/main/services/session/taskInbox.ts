/**
 * A task session's inbox: the Unix socket and per-session token Claude Code
 * exports to its hooks (`CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN`), which Dash's
 * SessionStart and UserPromptSubmit hooks report to the HookServer.
 *
 * In memory only: the token is a secret, never persisted or logged.
 *
 * One connection per message (auth line, user line, close). The token makes it
 * count as the session's own child, so bypassPermissions takes it without a
 * Deliver click; the model is told it came from another session, so it
 * approves nothing. The socket answers nothing, so all this knows is whether
 * the bytes were taken; it never retries (sent twice is a turn taken twice).
 *
 * No `electron` import, so this loads under vitest.
 */
import { createConnection } from 'net';
import { ExpectedError } from '@shared/caught';

/** Where one session takes messages, as its hooks reported it. */
export interface TaskInbox {
  socket: string;
  token: string;
  /** The session's transcript, from the same hook payload; null when it sent none. */
  transcriptPath: string | null;
}

/**
 * Every inbox reported for a task, by socket. A hook post only proves a
 * session in the task's folder (the agent may run `claude -p` there), so each
 * is a candidate; a send uses the live session's socket (claudeSessionRegistry).
 */
const inboxes = new Map<string, Map<string, TaskInbox>>();
const CANDIDATES_PER_TASK = 16;

export function setTaskInbox(taskId: string, inbox: TaskInbox): void {
  const candidates = inboxes.get(taskId) ?? new Map<string, TaskInbox>();
  candidates.delete(inbox.socket); // re-inserted as the newest
  candidates.set(inbox.socket, inbox);
  for (const socket of candidates.keys()) {
    if (candidates.size <= CANDIDATES_PER_TASK) break;
    candidates.delete(socket);
  }
  inboxes.set(taskId, candidates);
}

/** The inbox reported for the task's session on `socket` (its live session's). */
export function getTaskInbox(taskId: string, socket: string): TaskInbox | undefined {
  return inboxes.get(taskId)?.get(socket);
}

/** Drop the inbox on `socket`, or, with none given, every inbox of the task. */
export function dropTaskInbox(taskId: string, socket?: string): void {
  if (socket === undefined) inboxes.delete(taskId);
  else inboxes.get(taskId)?.delete(socket);
}

/** Claude Code closes a connection that sends no complete line in 30 s; a
 *  message is two short lines, so a few seconds is already a dead session. */
const TIMEOUT_MS = 5_000;

/** Why a write did not go through. `delivered: false` means the session
 *  certainly did not get it; true means it may have (sending again could make
 *  it take the turn twice). */
export class InboxWriteError extends ExpectedError {
  readonly delivered: 'no' | 'unknown';
  constructor(message: string, delivered: 'no' | 'unknown', cause?: unknown) {
    super(message, { cause });
    this.name = 'InboxWriteError';
    this.delivered = delivered;
  }
}

/** The bytes one message is: the auth line, then the user line. */
function inboxLines(token: string, text: string): string {
  return (
    JSON.stringify({ type: 'auth', token }) +
    '\n' +
    JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) +
    '\n'
  );
}

/** Write one message into a session's inbox. Resolves once the socket took the
 *  bytes; rejects with an InboxWriteError otherwise. */
export function postToInbox(
  inbox: Pick<TaskInbox, 'socket' | 'token'>,
  text: string,
  timeoutMs = TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let connected = false;
    const done = (error?: InboxWriteError): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const conn = createConnection(inbox.socket);
    const timer = setTimeout(() => {
      conn.destroy();
      done(
        new InboxWriteError(
          "the session's inbox did not answer in time",
          connected ? 'unknown' : 'no',
        ),
      );
    }, timeoutMs);
    conn.on('error', (err: NodeJS.ErrnoException) => {
      const gone = err.code === 'ENOENT' || err.code === 'ECONNREFUSED';
      done(
        new InboxWriteError(
          gone
            ? 'the session is no longer taking messages (its inbox socket is gone)'
            : `the session's inbox did not take the message: ${err.message}`,
          connected ? 'unknown' : 'no',
          err,
        ),
      );
    });
    conn.on('connect', () => {
      connected = true;
      conn.end(inboxLines(inbox.token, text), () => {
        conn.destroy();
        done();
      });
    });
  });
}

/** One message Dash wrote into a task's inbox, kept for `tasks reply`. */
export interface TaskMessageRecord {
  messageId: string;
  sentAt: number;
  /** The task's turn was running when it was sent, so that turn read it. */
  queued: boolean;
  noReply: boolean;
  /** The transcript the session wrote to when the message went out. */
  transcriptPath: string | null;
}

/** How many messages per task are kept for reply lookups. */
const MESSAGES_PER_TASK = 20;
const messages = new Map<string, TaskMessageRecord[]>();

export function recordTaskMessage(taskId: string, record: TaskMessageRecord): void {
  const list = messages.get(taskId) ?? [];
  list.push(record);
  if (list.length > MESSAGES_PER_TASK) list.splice(0, list.length - MESSAGES_PER_TASK);
  messages.set(taskId, list);
}

export function findTaskMessage(taskId: string, messageId: string): TaskMessageRecord | undefined {
  return messages.get(taskId)?.find((m) => m.messageId === messageId);
}

export function taskMessages(taskId: string): readonly TaskMessageRecord[] {
  return messages.get(taskId) ?? [];
}

/** The message record as one object: the port control's `tasks.message` and `tasks.reply` take. */
export const taskMessageLog = { recordTaskMessage, findTaskMessage, taskMessages };
export type TaskMessageLog = typeof taskMessageLog;

/** Forget a task's inbox and its messages (task deleted). */
export function forgetInbox(taskId: string): void {
  inboxes.delete(taskId);
  messages.delete(taskId);
}

/** @internal Tests only. */
export function resetTaskInboxes(): void {
  inboxes.clear();
  messages.clear();
}
