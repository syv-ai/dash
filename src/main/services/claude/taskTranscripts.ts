import * as fs from 'fs';
import * as path from 'path';
import type { Task } from '@shared/types';
import { DatabaseService, type TaskSession } from '@main/db';
import { claudeProjectDir } from './claudePaths';
import { readLiveSessions } from './claudeSessionRegistry';

/**
 * Where a task's transcripts are. A task's sessions are the ones recorded for
 * it (schema.taskSessions), never whatever its folder holds; a session's
 * transcript is `<session id>.jsonl` in one of the task's transcript dirs,
 * with its subagents' under `<session id>/` beside it.
 */

type TaskFolders = Pick<Task, 'id' | 'path' | 'previousPath'>;

/**
 * The dirs a task's sessions keep transcripts in: its folder's, its previous
 * folder's after a move by Dash, and any a session's hooks named. A session
 * that enters another worktree takes its transcript to that folder's dir
 * (verified live, 2.1.337), so the recorded dir comes first.
 */
export function taskTranscriptDirs(
  task: Pick<Task, 'path' | 'previousPath'>,
  sessions: readonly TaskSession[],
): string[] {
  const dirs = sessions.flatMap((s) => (s.transcriptPath ? [path.dirname(s.transcriptPath)] : []));
  for (const folder of [task.path, task.previousPath]) {
    if (folder) dirs.push(claudeProjectDir(folder));
  }
  return [...new Set(dirs)];
}

/** `sessionId`'s transcript in the first of `dirs` that holds it, else where the first would. */
function transcriptIn(dirs: readonly string[], sessionId: string): string {
  const files = dirs.map((dir) => path.join(dir, `${sessionId}.jsonl`));
  return files.find((f) => fs.existsSync(f)) ?? files[0]!;
}

/**
 * A task's transcript: its live session's (/clear and /compact fork a new id)
 * or its recorded one.
 */
export function sessionTranscriptPath(
  task: TaskFolders & Pick<Task, 'jobId' | 'sessionId'>,
): string | null {
  const live = task.jobId ? readLiveSessions().get(task.jobId)?.sessionId : null;
  const sessionId = live ?? task.sessionId;
  if (!sessionId) return null;
  const sessions = DatabaseService.getTaskSessions(task.id);
  const own = sessions.filter((s) => s.sessionId === sessionId);
  return transcriptIn(taskTranscriptDirs(task, [...own, ...sessions]), sessionId);
}

/** When the task's conversation last changed (its transcript's mtime, epoch
 *  ms), or null before it has one. */
export function sessionLastActiveMs(
  task: TaskFolders & Pick<Task, 'jobId' | 'sessionId'>,
): number | null {
  const file = sessionTranscriptPath(task);
  if (!file) return null;
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * The task's session whose transcript changed last, for a dispatch of a task
 * with none recorded as current: newest mtime follows /clear and /compact,
 * which each write a fresh file. Null when none of its sessions has one.
 */
export function latestTaskSession(
  task: TaskFolders,
  sessions: readonly TaskSession[],
): string | null {
  const dirs = taskTranscriptDirs(task, sessions);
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
 * Where the transcript of each session Claude Code keeps for a folder is, for
 * the one-time seed of the tasks that had their folder to themselves
 * (db/migrate). A session whose own transcript is gone but whose subagents'
 * remain (`<session id>/`) counts too.
 */
export function folderTranscripts(folder: string): string[] {
  const dir = claudeProjectDir(folder);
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
  } catch {
    return [];
  }
}
