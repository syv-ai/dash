// Not Electron's `fs`, as in keptScratch.ts: a tool result can be an `.asar`.
import * as fs from 'original-fs';
import * as os from 'os';
import * as path from 'path';
import { joinNames } from '@shared/accounts';
import { caught } from '@shared/caught';
import { pathIn, tildePath } from '@shared/paths';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import {
  accountsService,
  claudeHomes,
  currentSessionId,
  findConversation,
  homeOf,
  latestConversation,
  tokenStatsService,
  type ClaudeHome,
} from '@main/services/claude';
import { IpcError } from '@main/utils/errors';
import { removeTreeOnceFree } from '@main/utils/removeTree';
import { toastRenderer } from '@main/utils/toast';
import { supervisorService } from './SupervisorService';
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
      `Dash can't read ${nameOf(to)}'s folder now, so the conversation stays where it is.`,
      'UNAVAILABLE',
    );
  }
  if (exists === 'yes' || fs.lstatSync(folderOf(target), { throwIfNoEntry: false })) {
    throw new IpcError(
      `${nameOf(to)} already has files of this conversation, and Dash writes over none. It stays where it is.`,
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
  assertNoCopyOwed(sessionId);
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
  // The next write says that this one is the conversation, and the other may go.
  await flush(folderOf(target));
  await flush(target);
  await flushFolder(path.dirname(target));
  if (!(await isHeldBy(transcript, target))) {
    throw new IpcError('It changed while it was copied: something still writes to it', 'CONFLICT');
  }
}

/** The file system's own, so read once: a test that runs as on another platform keeps its host's files. */
const onWindows = process.platform === 'win32';

/** Has a folder's own entries on disk. Windows opens no folder for that. */
async function flushFolder(dir: string): Promise<void> {
  if (!onWindows) await sync(dir, 'r');
}

async function sync(file: string, flags: 'r' | 'r+'): Promise<void> {
  const handle = await fs.promises.open(file, flags);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Has a file, or a folder with all in it, on disk; nothing there is fine. */
async function flush(at: string): Promise<void> {
  const stat = fs.lstatSync(at, { throwIfNoEntry: false });
  if (stat?.isDirectory()) {
    for (const name of await fs.promises.readdir(at)) await flush(path.join(at, name));
    await flushFolder(at);
  } else if (stat?.isFile()) {
    // Windows flushes only what is open for writing, which a read-only file isn't on other systems.
    await sync(at, onWindows ? 'r+' : 'r');
  }
}

const CHUNK_BYTES = 1024 * 1024;

/** Whether the file `kept` begins with every byte of the file `spare`. */
async function beginsWith(kept: string, spare: string): Promise<boolean> {
  const [ours, theirs] = [await fs.promises.open(kept, 'r'), await fs.promises.open(spare, 'r')];
  try {
    const [a, b] = [Buffer.alloc(CHUNK_BYTES), Buffer.alloc(CHUNK_BYTES)];
    for (let at = 0; ; ) {
      const { bytesRead } = await theirs.read(b, 0, CHUNK_BYTES, at);
      if (bytesRead === 0) return true;
      // A read can answer with less than was asked for.
      for (let got = 0; got < bytesRead; ) {
        const read = await ours.read(a, got, bytesRead - got, at + got);
        if (read.bytesRead === 0) return false;
        got += read.bytesRead;
      }
      if (a.compare(b, 0, bytesRead, 0, bytesRead) !== 0) return false;
      at += bytesRead;
    }
  } finally {
    await Promise.all([ours.close(), theirs.close()]);
  }
}

/** Whether `kept` has all that `spare`, a file, a link or a folder, has; a spare that isn't there has nothing. */
async function hasAllOf(kept: string, spare: string): Promise<boolean> {
  const [ours, theirs] = [kept, spare].map((at) => fs.lstatSync(at, { throwIfNoEntry: false }));
  if (!theirs) return true;
  if (!ours) return false;
  if (theirs.isSymbolicLink()) {
    if (!ours.isSymbolicLink()) return false;
    return (await fs.promises.readlink(kept)) === (await fs.promises.readlink(spare));
  }
  if (theirs.isFile()) return ours.isFile() && (await beginsWith(kept, spare));
  if (!theirs.isDirectory() || !ours.isDirectory()) return false;
  for (const name of await fs.promises.readdir(spare)) {
    if (!(await hasAllOf(path.join(kept, name), path.join(spare, name)))) return false;
  }
  return true;
}

/**
 * The one rule by which a copy of a conversation may be deleted: the one that
 * stays holds all of it. Each file of a session only grows, so each is to begin
 * with all the bytes of the copy's. Anything else is work that is nowhere but there.
 */
const isHeldBy = async (spare: string, kept: string): Promise<boolean> =>
  (await hasAllOf(kept, spare)) && (await hasAllOf(folderOf(kept), folderOf(spare)));

/** The account whose folder a transcript is in, as a sentence names it: it can be removed from Dash meanwhile. */
const accountHolding = (transcript: string): string => {
  const home = claudeHomes().find((one) => pathIn(one.projectsDir(), transcript) !== null);
  return (home && nameOf(home)) ?? 'an account no longer in Dash';
};

/**
 * End the task's last move: delete the spare. Never the only copy, nor one in
 * the account the conversation is in, nor one with more in it than that
 * (`isHeldBy`): then both stay, and the person is told, once. That one is only
 * looked at `again` for another move. Never throws: one that can't be deleted
 * now stays on record for the next start.
 */
export async function dropSpare(taskId: string, { again = false } = {}): Promise<void> {
  const spare = databaseService.getSpareTranscript(taskId);
  const task = databaseService.getTask(taskId);
  if (spare === null || !task) return;
  const isToldOf = databaseService.doesSpareStay(taskId);
  if (isToldOf && !again) return;
  const home = homeOf(task);
  const kept = findConversation(home, sessionOf(spare));
  // It can't be told now, as with the disk away.
  if (kept.exists === 'unknown') return;
  try {
    if (kept.exists === 'yes' && pathIn(home.projectsDir(), spare) === null) {
      if (!(await isHeldBy(spare, kept.file))) {
        if (isToldOf) return;
        databaseService.setSpareStays(taskId);
        tellTwoCopies(task, nameOf(home), accountHolding(spare));
        return;
      }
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

/** Refuses a move while the copy an earlier one left is still there: only one is ever on record. */
export function assertNoSpare(taskId: string): void {
  const spare = databaseService.getSpareTranscript(taskId);
  if (spare === null) return;
  const account = accountHolding(spare);
  if (databaseService.doesSpareStay(taskId)) {
    throw new IpcError(
      `The copy of this conversation on ${account} has more in it, so Dash deletes neither and the conversation stays where it is. Nothing is lost. To move it, first put that copy away: ${tildePath(spare, os.homedir())}, and the folder of that name beside it.`,
      'CONFLICT',
    );
  }
  throw new IpcError(
    `Dash couldn't delete the copy of this conversation that its last move left on ${account}. The conversation stays where it is: try again once that folder can be changed.`,
    'UNAVAILABLE',
  );
}

function tellTwoCopies(task: StoredTask, kept: string | undefined, other: string) {
  toastRenderer({
    kind: 'warning',
    title: `${task.name} has two copies of its conversation`,
    // Who wrote there can't be told: a session, or a start that Claude Code then refused.
    description: `It continues on ${kept}. The copy on ${other} has something in it that this one hasn't, so Dash deleted neither.`,
    key: `two-copies:${task.id}`,
    lasting: true,
  });
}

/** Refuses a move of `sessionId` from under a task that is still to start as a copy of it. */
export function assertNoCopyOwed(sessionId: string): void {
  const names = databaseService
    .getTasksOwedCopyOf(sessionId)
    .filter(({ id }) => owedCopy(id) !== null)
    .map(({ name }) => name);
  if (names.length === 0) return;
  const [are, them] = names.length === 1 ? ['is', 'it'] : ['are', 'them'];
  throw new IpcError(
    `${joinNames(names)} ${are} still to start as a copy of this conversation, on the account it is on. Send ${them} a first message, or delete ${them}, then move this one.`,
    'CONFLICT',
  );
}

/** Between two looks at whether a session has ended: a listing may trail the `claude stop` before it. */
const ENDING_LOOKS_MS = [0, 300, 700, 1500];

/** Refuses unless the account's own listing, made now, says that nothing runs the session there. */
export async function assertEnded(
  home: ClaudeHome,
  session: { sessionId: string | null; jobId: string | null },
): Promise<void> {
  let cause: unknown;
  try {
    for (const ms of ENDING_LOOKS_MS) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (!(await supervisorService.findRunning(home, session))) return;
    }
  } catch (err) {
    cause = err;
  }
  throw new IpcError(
    `The session may still run on ${nameOf(home)}, so its conversation stays there. End it, then try again.`,
    'UNAVAILABLE',
    { cause },
  );
}

/**
 * Refuses an account where Claude Code can't list its sessions. A start that
 * failed there couldn't be told from one that runs, so the conversation would
 * be held there with nothing to end.
 */
export async function assertLists(home: ClaudeHome): Promise<void> {
  try {
    await supervisorService.listIn(home);
  } catch (err) {
    throw new IpcError(
      `Claude Code didn't answer on ${nameOf(home)}, so the conversation stays where it is. Try again once it works there.`,
      'UNAVAILABLE',
      { cause: err },
    );
  }
}

/** Between two looks for a session just asked for: its row may trail its start. */
const STARTING_LOOKS_MS = [0, 400, 800];

/** The job that runs `sessionId` in `home`, though its start named none; `unknown` where the listing can't say. */
export async function runningJob(
  home: ClaudeHome,
  sessionId: string,
): Promise<{ jobId: string } | 'none' | 'unknown'> {
  try {
    for (const ms of STARTING_LOOKS_MS) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      const row = await supervisorService.findRunning(home, { sessionId, jobId: null });
      if (row) return row.id ? { jobId: row.id } : 'unknown';
    }
    return 'none';
  } catch (err) {
    caught('conversationMove.runningJob', err);
    return 'unknown';
  }
}
