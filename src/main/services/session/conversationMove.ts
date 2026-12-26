// Not Electron's `fs`, as in keptScratch.ts: a tool result can be an `.asar`.
import * as fs from 'original-fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { pathIn } from '@shared/paths';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import {
  accountsService,
  currentSessionId,
  findConversation,
  homeOf,
  latestConversation,
  tokenStatsService,
  type ClaudeHome,
} from '@main/services/claude';
import { IpcError } from '@main/utils/errors';
import { removeTreeOnceFree } from '@main/utils/removeTree';
import { ConversationUnreadableError, owedCopy, taskConversation } from './taskSessions';

/**
 * The files of a conversation that moves to another account: its transcript,
 * and the folder of the session's name beside it (its subagents' transcripts,
 * tool results). They are copied as they are, the lines that say whose the
 * session is too: whether it may go on elsewhere is Claude Code's to ask.
 *
 * `tasks.session_home` alone says where the conversation is. Whatever else is
 * there meanwhile is on record as the spare (`tasks.spare_transcript`) from
 * before its first byte to after its last, so a move cut short at any point is
 * ended the same way: the spare goes (`dropSpare`), by the next start or move.
 */

const EXTENSION = '.jsonl';
const folderOf = (transcript: string): string => transcript.slice(0, -EXTENSION.length);
const sessionOf = (transcript: string): string => path.basename(transcript, EXTENSION);

/** A conversation, and what its transcript is to be called in the other account. */
export interface PlannedMove {
  from: ClaudeHome;
  sessionId: string;
  transcript: string;
  target: string;
}

/** Nobody has written to the task yet. */
export class NothingToMoveError extends IpcError {
  constructor() {
    super('The task has no conversation to move yet.', 'CONFLICT');
    this.name = 'NothingToMoveError';
  }
}

const nameOf = (home: ClaudeHome) => accountsService.nameOf(home.id);

/** Refuses a session that `to` has anything of: nothing there is ever written over. */
function assertFree(to: ClaudeHome, sessionId: string, target: string): void {
  const { exists } = findConversation(to, sessionId);
  // No `projects` is no answer by itself: no session ran there yet, or its disk is away.
  const isUnused =
    fs.existsSync(to.configDir()) &&
    fs.lstatSync(to.projectsDir(), { throwIfNoEntry: false }) === undefined;
  if (exists === 'unknown' && !isUnused) {
    throw new IpcError(
      `Dash can't read the folder of the account ${nameOf(to)} now, so the conversation stays where it is.`,
      'UNAVAILABLE',
    );
  }
  if (exists === 'yes' || fs.lstatSync(folderOf(target), { throwIfNoEntry: false })) {
    throw new IpcError(
      `The account ${nameOf(to)} already has files of this conversation, and Dash writes over none. It stays where it is.`,
      'CONFLICT',
    );
  }
}

/**
 * What moving the task's conversation to `to` takes; `here` when it is there
 * already, `none` when nothing is written yet. Refuses what can't be moved.
 */
export function planMove(task: StoredTask, to: ClaudeHome): PlannedMove | 'here' | 'none' {
  const conversation = taskConversation(task);
  if (conversation.exists === 'no') return 'none';
  const from = conversation.home;
  if (from.id === to.id) return 'here';
  if (conversation.exists === 'unknown') throw new ConversationUnreadableError(from);
  if (owedCopy(task.id) !== null) {
    throw new IpcError(
      `"${task.name}" is to start as a copy of its main task's conversation, on that one's account. Write to it once, then move it.`,
      'CONFLICT',
    );
  }
  let sessionId = currentSessionId(task);
  if (!sessionId) {
    const latest = latestConversation(databaseService.getTaskSessions(task.id));
    if (latest.exists === 'yes') sessionId = latest.sessionId;
  }
  const found = sessionId ? findConversation(from, sessionId) : null;
  // A first turn that has written nothing yet.
  if (!sessionId || found?.exists !== 'yes') return 'none';
  const target = path.join(to.projectsDir(), path.relative(from.projectsDir(), found.file));
  assertFree(to, sessionId, target);
  return { from, sessionId, transcript: found.file, target };
}

/** Copies the conversation's files, the transcript last: with that one there, all are. */
export async function copyConversation(transcript: string, target: string): Promise<void> {
  // Only the person's, as Claude Code makes its own.
  await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const copy = (from: string, to: string) =>
    fs.promises.cp(from, to, {
      recursive: true,
      force: false,
      errorOnExist: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      // No second copy on disk where the file system can share one.
      mode: fs.constants.COPYFILE_FICLONE,
    });
  if (fs.existsSync(folderOf(transcript))) await copy(folderOf(transcript), folderOf(target));
  await copy(transcript, target);
  const [was, is] = await Promise.all([transcript, target].map((f) => fs.promises.stat(f)));
  if (was!.size !== is!.size) throw new Error('The transcript changed while it was copied');
}

/**
 * End the task's last move: delete the spare. Never the only copy, nor one in
 * the account the conversation is in. Never throws: one that can't be deleted
 * now stays on record for the next start.
 */
export async function dropSpare(taskId: string): Promise<void> {
  const spare = databaseService.getSpareTranscript(taskId);
  const task = databaseService.getTask(taskId);
  if (spare === null || !task) return;
  const home = homeOf(task);
  const { exists } = findConversation(home, sessionOf(spare));
  // It can't be told now, as with the disk away.
  if (exists === 'unknown') return;
  try {
    if (exists === 'yes' && pathIn(home.projectsDir(), spare) === null) {
      await removeTreeOnceFree(spare);
      await removeTreeOnceFree(folderOf(spare));
    }
    databaseService.forgetSpareTranscript(taskId);
    // Read again without it.
    void tokenStatsService.recomputeForTask(taskId);
  } catch (err) {
    caught('conversationMove.dropSpare', err, `${spare} stays until task ${taskId}'s next start`);
  }
}
