import * as fs from 'fs';
import * as path from 'path';
import { caught, caughtAs } from '@shared/caught';
import { pathIn } from '@shared/paths';
import type { Task } from '@shared/types';
import { databaseService, type TaskSession } from '@main/db';
import type { ClaudeHome } from './claudePaths';
import { claudeHomes, homeOf } from './homes';
import { liveSessions, type LiveSessionOf } from './claudeSessionRegistry';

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

/** `sessionId`'s transcript in the first of `dirs` that holds it, else where the first would. */
function transcriptIn(dirs: readonly string[], sessionId: string): string {
  const files = transcriptFiles(dirs, sessionId);
  return files.find((f) => fs.existsSync(f)) ?? files[0]!;
}

type TranscriptTask = TaskFolders & Pick<Task, 'jobId' | 'sessionId' | 'sessionHome'>;

/** Where `task`'s transcript may be, the likeliest first; none without a
 *  session. */
function transcriptCandidates(task: TranscriptTask, liveOf: LiveSessionOf): string[] {
  const sessionId = liveOf(task)?.sessionId ?? task.sessionId;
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

/**
 * Whether `home` still has `sessionId`'s transcript, whichever folder it
 * ran in: `--resume` finds it by its id, that folder there or not (verified
 * live, 2.1.358). Throws when the transcripts can't be listed.
 */
export function transcriptExists(home: ClaudeHome, sessionId: string): boolean {
  const projects = home.projectsDir();
  try {
    return fs
      .readdirSync(projects)
      .some((dir) => fs.existsSync(path.join(projects, dir, `${sessionId}.jsonl`)));
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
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

/**
 * The task's session whose transcript changed last, for a dispatch of a task
 * with none recorded as current: newest mtime follows /clear and /compact,
 * which each write a fresh file. Null when none of its sessions has one.
 * `home`: the one it starts in; a transcript in another account's is not found there.
 */
export function latestTaskSession(
  task: TaskFolders,
  sessions: readonly TaskSession[],
  home?: ClaudeHome,
): string | null {
  const others = home ? claudeHomes().filter((other) => other.id !== home.id) : [];
  const dirs = taskTranscriptDirs(task, sessions).filter(
    (dir) => !others.some((other) => pathIn(other.projectsDir(), dir) !== null),
  );
  if (dirs.length === 0) return null;
  let latest: { sessionId: string; mtimeMs: number } | null = null;
  for (const { sessionId } of sessions) {
    let mtimeMs: number;
    try {
      mtimeMs = fs.statSync(transcriptIn(dirs, sessionId)).mtimeMs;
    } catch {
      continue;
    }
    if (!latest || mtimeMs > latest.mtimeMs) latest = { sessionId, mtimeMs };
  }
  return latest?.sessionId ?? null;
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
