import * as fs from 'fs';
import * as path from 'path';
import { caught, caughtAs } from '@shared/caught';
import { pathIn } from '@shared/paths';
import type { Task } from '@shared/types';
import { databaseService, type TaskSession } from '@main/db';
import { DEFAULT_HOME, type ClaudeHome } from './claudePaths';
import { claudeHomes, homeOf } from './homes';
import { currentSessionId, liveSessions, type LiveSessionOf } from './claudeSessionRegistry';

/**
 * Where a task's transcripts are. A task's sessions are the ones recorded for
 * it (schema.taskSessions), never whatever its folder holds; a session's
 * transcript is `<session id>.jsonl` in one of the task's transcript dirs,
 * with its subagents' under `<session id>/` beside it.
 */

/** Whether a file system call failed because nothing is there. */
export const isMissing = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';

type TaskFolders = Pick<Task, 'id' | 'path' | 'previousPath'>;

/**
 * The dirs a task's sessions keep transcripts in: its folder's, its previous
 * folder's after a move by Dash, and any a session's hooks named. A session
 * that enters another worktree takes its transcript to that folder's dir
 * (verified live, 2.1.337), so the recorded dir comes first.
 */
export function taskTranscriptDirs(task: TaskFolders, sessions: readonly TaskSession[]): string[] {
  const dirs = sessions.flatMap((s) => (s.transcriptPath ? [path.dirname(s.transcriptPath)] : []));
  const home = homeOf(task.id);
  for (const folder of [task.path, task.previousPath]) {
    if (folder) dirs.push(home.projectDir(folder));
  }
  return [...new Set(dirs)];
}

/** The dirs any of `task`'s recorded sessions may keep its transcript in. */
export const taskTranscriptFolders = (task: TaskFolders): string[] =>
  taskTranscriptDirs(task, databaseService.getTaskSessions(task.id));

/**
 * Every transcript `sessionId` may have in `dir` (one of taskTranscriptDirs):
 * its `main` one, there or not, and its subagents' and workflows' (`nested`),
 * written to `<session id>/subagents/**`. Only the session's own folder is
 * listed: a dir can hold other tasks' sessions and the person's own.
 * `unlisted` is that folder when it is there but can't be listed now, and why.
 */
export async function sessionTranscriptsIn(
  dir: string,
  sessionId: string,
): Promise<{
  main: string;
  nested: string[];
  unlisted: { folder: string; err: unknown } | null;
}> {
  const main = path.join(dir, `${sessionId}.jsonl`);
  const folder = path.join(dir, sessionId);
  try {
    const entries = await fs.promises.readdir(folder, { recursive: true });
    const nested = entries.filter((e) => e.endsWith('.jsonl')).map((e) => path.join(folder, e));
    return { main, nested, unlisted: null };
  } catch (err) {
    return { main, nested: [], unlisted: isMissing(err) ? null : { folder, err } };
  }
}

/** Where `sessionId`'s transcript may be, one file per dir, in `dirs`' order. */
function transcriptFiles(dirs: readonly string[], sessionId: string): string[] {
  return dirs.map((dir) => path.join(dir, `${sessionId}.jsonl`));
}

type TranscriptTask = TaskFolders & Pick<Task, 'jobId' | 'sessionId' | 'sessionHome'>;

/** Where `task`'s transcript may be, the likeliest first; none without a
 *  session. */
function transcriptCandidates(task: TranscriptTask, liveOf: LiveSessionOf): string[] {
  const sessionId = currentSessionId(task, liveOf);
  if (!sessionId) return [];
  const sessions = databaseService.getTaskSessions(task.id);
  const own = sessions.filter((s) => s.sessionId === sessionId);
  return transcriptFiles(taskTranscriptDirs(task, [...own, ...sessions]), sessionId);
}

/**
 * A task's transcript: its live session's (/clear and /compact fork a new id)
 * or its recorded one.
 */
export function sessionTranscriptPath(task: TranscriptTask): string | null {
  const files = transcriptCandidates(task, liveSessions());
  return files.find((f) => fs.existsSync(f)) ?? files[0] ?? null;
}

/** The home a transcript is in. One in no account's folder is taken for Dash's own. */
const homeHolding = (file: string): ClaudeHome =>
  claudeHomes().find(
    (home) => home.id !== DEFAULT_HOME.id && pathIn(home.projectsDir(), file) !== null,
  ) ?? DEFAULT_HOME;

/** A session's conversation: its transcript, which comes with the first message; `unknown` while the folder it would be in can't be read. */
type Found = { exists: 'yes'; file: string } | { exists: 'no' | 'unknown' };

/**
 * Looks sessions up by id in `home`, through every project folder there, as
 * `--resume` does (verified live, 2.1.358): one that entered another worktree
 * has its transcript in a folder Dash may not know. The one owner of whether a
 * session has a conversation.
 *
 * No `projects` in `home` says nothing by itself: the folder can be away, as
 * with its disk. It is one no session has made yet only where the folder of
 * `jobId`, a job started there, is.
 */
function conversationsIn(home: ClaudeHome, jobId: string | null): (sessionId: string) => Found {
  const projects = home.projectsDir();
  let folders: string[];
  try {
    folders = fs.readdirSync(projects);
  } catch (err) {
    // A link that leads to a disk that is away is there, unlike what it leads to.
    const isUnmade =
      isMissing(err) &&
      jobId !== null &&
      fs.lstatSync(projects, { throwIfNoEntry: false }) === undefined &&
      fs.existsSync(path.join(home.jobsDir(), jobId));
    return () => ({ exists: isUnmade ? 'no' : 'unknown' });
  }
  return (sessionId) => {
    let exists: 'no' | 'unknown' = 'no';
    for (const folder of folders) {
      const file = path.join(projects, folder, `${sessionId}.jsonl`);
      try {
        fs.statSync(file);
        return { exists: 'yes', file };
      } catch (err) {
        // ENOTDIR: a file beside the folders.
        if (!isMissing(err) && (err as NodeJS.ErrnoException).code !== 'ENOTDIR') {
          exists = 'unknown';
        }
      }
    }
    return { exists };
  };
}

/** `sessionId`'s transcript in `home`, or whether that can't be told. */
export const findConversation = (home: ClaudeHome, sessionId: string): Found =>
  conversationsIn(home, null)(sessionId);

/** Whether `home` has `sessionId`'s conversation, for a session that is not a task's current one. */
export const conversationExists = (home: ClaudeHome, sessionId: string): Found['exists'] =>
  findConversation(home, sessionId).exists;

/** The transcript of the task's session `sessionId`, or whether that can't be told. */
export const findSessionConversation = (task: TranscriptTask, sessionId: string): Found =>
  conversationsIn(homeOf(task), task.jobId)(sessionId);

/** Whether the session the task's job is in, or `sessionId` where the caller knows it, has a conversation. */
export function sessionConversation(task: TranscriptTask, sessionId?: string): Found['exists'] {
  const id = sessionId ?? currentSessionId(task);
  return id ? findSessionConversation(task, id).exists : 'no';
}

/** The first of `files` that exists, as its mtime (epoch ms); null when none does. */
async function firstMtimeMs(files: readonly string[]): Promise<number | null> {
  const stats = await Promise.all(
    files.map((f) => fs.promises.stat(f).catch(caughtAs('taskTranscripts.stat', null))),
  );
  return stats.find((st) => st !== null)?.mtimeMs ?? null;
}

/** When each task's conversation last changed (its transcript's mtime, epoch
 *  ms), by task id; null before it has one. Stats off main's thread, all at
 *  once, and reads the live sessions at most once. */
export async function sessionsLastActiveMs(
  tasks: readonly TranscriptTask[],
): Promise<Record<string, number | null>> {
  const liveOf = liveSessions();
  const times = await Promise.all(
    tasks.map((task) => firstMtimeMs(transcriptCandidates(task, liveOf))),
  );
  return Object.fromEntries(tasks.map((task, i) => [task.id, times[i] ?? null]));
}

/** The conversation a task without a current session goes on in: the session, and the home that holds it. */
export type LatestConversation =
  | { exists: 'yes'; home: ClaudeHome; sessionId: string }
  | { exists: 'unknown'; home: ClaudeHome }
  | { exists: 'no' };

/** Whether `file`, a transcript in `home`, may be there unseen: its own folder, or all of them, can't be looked in. */
function isHidden(file: string, home: ClaudeHome): boolean {
  try {
    fs.statSync(file);
    return false;
  } catch (err) {
    return !isMissing(err) || !fs.existsSync(home.projectsDir());
  }
}

/**
 * The recorded session whose transcript changed last, in whichever account:
 * newest mtime follows /clear and /compact, which each write a fresh file.
 * `unknown` when none is found and the account of one can't be read now, or
 * when that one's hooks named its transcript there: it may be the newer.
 */
export function latestConversation(sessions: readonly TaskSession[]): LatestConversation {
  if (sessions.length === 0) return { exists: 'no' };
  const lookups = claudeHomes().map((home) => ({ home, find: conversationsIn(home, null) }));
  let latest: { sessionId: string; home: ClaudeHome; mtimeMs: number } | null = null;
  let unread: ClaudeHome | null = null;
  /** As `unread`, of a session whose hooks named its transcript where nothing can be seen. */
  let hidden: ClaudeHome | null = null;
  for (const { sessionId, transcriptPath } of sessions) {
    // Its hooks name its path; one without is from before there were accounts.
    const recordedIn = transcriptPath ? homeHolding(transcriptPath) : DEFAULT_HOME;
    for (const { home, find } of lookups) {
      const found = find(sessionId);
      if (found.exists === 'unknown' && home.id === recordedIn.id) {
        unread ??= home;
        if (transcriptPath && isHidden(transcriptPath, home)) hidden ??= home;
      }
      if (found.exists !== 'yes') continue;
      const mtimeMs = fs.statSync(found.file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      if (!latest || mtimeMs > latest.mtimeMs) latest = { sessionId, home, mtimeMs };
    }
  }
  const away = latest ? hidden : unread;
  if (away) return { exists: 'unknown', home: away };
  return latest
    ? { exists: 'yes', home: latest.home, sessionId: latest.sessionId }
    : { exists: 'no' };
}

/**
 * Where the transcript of each session `home` keeps for a folder is, for
 * the one-time seed of the tasks that had their folder to themselves
 * (db/migrate). A session whose own transcript is gone but whose subagents'
 * remain (`<session id>/`) counts too.
 */
export function folderTranscripts(home: ClaudeHome, folder: string): string[] {
  const dir = home.projectDir(folder);
  try {
    const sessions = fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) =>
        entry.isDirectory()
          ? [entry.name]
          : entry.name.endsWith('.jsonl')
            ? [entry.name.slice(0, -'.jsonl'.length)]
            : [],
      );
    return [...new Set(sessions)].map((sessionId) => path.join(dir, `${sessionId}.jsonl`));
  } catch (err) {
    caught('taskTranscripts.list', err);
    return [];
  }
}
