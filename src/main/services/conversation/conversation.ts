import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import type {
  ConversationEntry,
  ConversationPage,
  ConversationRange,
} from '@shared/conversation/transcript';
import type { StoredTask } from '@shared/types';
import { isMissing, sessionTranscriptPath, taskTranscriptFolders } from '@main/services/claude';
import { databaseService } from '@main/db';
import { hasConversation, onTaskSessionNoted } from '@main/services/session';
import { watchFolder } from '@main/utils/watchFolder';
import { transcriptEntry } from './transcriptEntry';

/** Read back this much at a time until a page has `PAGE_ENTRIES` to draw. */
const CHUNK_BYTES = 512 * 1024;
const PAGE_ENTRIES = 60;
/** Most read at once of what was written since: it holds main up, about 10 ms a megabyte. One picture is under it. */
const READ_ON_BYTES = 8 * 1024 * 1024;
const DEBOUNCE_MS = 150;
const NEWLINE = 0x0a;

const sessionOf = (file: string) => path.basename(file, '.jsonl');

/**
 * A stretch of the conversation in a task's session, from the session's own
 * transcript file; null when it has none yet. A range in another session than
 * the task's current one (`/clear` starts a new file), past the file's end, or
 * with too much after it to read at once answers the newest stretch. Throws where its account's folder can't be read:
 * that a file isn't seen there says nothing.
 */
export async function readConversation(
  task: StoredTask,
  range: ConversationRange,
): Promise<ConversationPage | null> {
  const file = sessionTranscriptPath(task);
  if (!file) return null;
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(file);
  } catch (err) {
    // Throws in words for the person where the folder can't be read.
    hasConversation(task);
    if (isMissing(err)) return null;
    throw err;
  }
  try {
    const { size } = await handle.stat();
    const sessionId = sessionOf(file);
    const known = range.at !== 'newest' && range.sessionId === sessionId && range.offset <= size;
    if (!known) return { sessionId, ...(await readBack(handle, size)) };
    if (range.at === 'before') return { sessionId, ...(await readBack(handle, range.offset)) };
    const stretch =
      size - range.offset > READ_ON_BYTES
        ? await readBack(handle, size)
        : await readOn(handle, range.offset, size);
    return { sessionId, ...stretch };
  } finally {
    await handle.close();
  }
}

type Stretch = Omit<ConversationPage, 'sessionId'>;

async function bytes(handle: fs.promises.FileHandle, from: number, to: number): Promise<Buffer> {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(to - from), 0, to - from, from);
  return buffer.subarray(0, bytesRead);
}

const entriesIn = (lines: Buffer): ConversationEntry[] =>
  lines
    .toString('utf8')
    .split('\n')
    .flatMap((line) => (line ? (transcriptEntry(line) ?? []) : []));

/** The whole lines from `from` on. One still being written waits for its end. */
async function readOn(
  handle: fs.promises.FileHandle,
  from: number,
  size: number,
): Promise<Stretch> {
  const read = await bytes(handle, from, size);
  const whole = read.subarray(0, read.lastIndexOf(NEWLINE) + 1);
  return { entries: entriesIn(whole), start: from, end: from + whole.length };
}

/** The whole lines that end at or before `to`, as many chunks back as a page takes. */
async function readBack(handle: fs.promises.FileHandle, to: number): Promise<Stretch> {
  const entries: ConversationEntry[] = [];
  let drawn = 0;
  let end = to;
  let isLast = true;
  // The end of the line the chunk before begins in.
  let rest = Buffer.alloc(0);
  let from = to;
  while (from > 0) {
    const next = Math.max(0, from - CHUNK_BYTES);
    let held = Buffer.concat([await bytes(handle, next, from), rest]);
    from = next;
    if (isLast) {
      // What follows the file's last newline is still being written.
      held = held.subarray(0, held.lastIndexOf(NEWLINE) + 1);
      end = from + held.length;
      isLast = held.length === 0;
    }
    const cut = from === 0 ? 0 : held.indexOf(NEWLINE) + 1;
    const read = entriesIn(held.subarray(cut));
    rest = held.subarray(0, cut);
    entries.unshift(...read);
    drawn += read.filter(({ blocks }) => blocks.length).length;
    if (drawn >= PAGE_ENTRIES) return { entries, start: from + cut, end };
  }
  return { entries, start: 0, end };
}

/**
 * Calls `onWrite` when `file` is written; null where it isn't there to watch.
 * Where a folder's events come through a service of macOS that can be seconds
 * late or drop them, a file's come from the kernel at once.
 */
function watchFile(file: string | null, onWrite: () => void): (() => void) | null {
  if (!file) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const watcher = fs.watch(file, () => {
      clearTimeout(timer);
      timer = setTimeout(onWrite, DEBOUNCE_MS);
    });
    watcher.on('error', (err) => caught('conversation.watchFile', err));
    return () => {
      clearTimeout(timer);
      watcher.close();
    };
  } catch (err) {
    // Not written yet: its folder tells once it is.
    if (!isMissing(err)) caught('conversation.watchFile', err);
    return null;
  }
}

/** Calls `onChange` when a transcript of the task's sessions is written, moves, or a new one starts. */
export function watchConversation(task: StoredTask, onChange: () => void): () => void {
  /** Its job and account are others after a restart or a move. */
  const current = () => databaseService.getTask(task.id) ?? task;
  const watch = () => {
    let file = sessionTranscriptPath(current());
    let closeFile = watchFile(file, onChange);
    /** The folder has another transcript, or the first. */
    const changed = () => {
      const now = sessionTranscriptPath(current());
      if (now !== file || !closeFile) {
        closeFile?.();
        file = now;
        closeFile = watchFile(file, onChange);
      }
      onChange();
    };
    const folders = taskTranscriptFolders(current()).map((dir) =>
      watchFolder(dir, {
        debounceMs: DEBOUNCE_MS,
        onChange: changed,
        // A subagent's transcript, in its session's own folder, is no part of it.
        ignore: (file) => path.dirname(file) !== '.' || !file.endsWith('.jsonl'),
      }),
    );
    return [...folders, () => closeFile?.()];
  };
  let closers = watch();
  const close = () => closers.forEach((stop) => stop());
  // A session that enters another worktree takes its transcript to that folder's, and a move to another account to that one's.
  const stopListening = onTaskSessionNoted((taskId) => {
    if (taskId !== task.id) return;
    close();
    closers = watch();
    onChange();
  });
  return () => {
    stopListening();
    close();
  };
}
