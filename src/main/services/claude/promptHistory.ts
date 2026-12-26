import * as fs from 'fs';
import * as path from 'path';
import { caught, caughtAs } from '@shared/caught';
import { joined, type Message } from '@shared/message';
import { pathIn } from '@shared/paths';
import type { Task } from '@shared/types';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import {
  checkPromptHistoryLine,
  type PromptHistoryLine,
} from '@main/claudeContract/internalSchemas';
import type { ClaudeHome } from './claudePaths';
import { currentSessionId } from './claudeSessionRegistry';
import { homeOf } from './homes';
import { isMissing } from './taskTranscripts';

/** As many as Claude Code goes back through. */
const MOST = 100;

/** Where a prompt says a long paste or an image was. */
const PLACEHOLDER = /(\[(?:Pasted text|Image) #\d+(?: \+\d+ lines?)?\])/;

/**
 * What the person sent in the task's folder before, newest first, its current
 * session's ahead of any other's: the order Claude Code's own message box goes
 * back through them in.
 */
export async function readPromptHistory(
  task: Pick<Task, 'id' | 'path' | 'jobId' | 'sessionId' | 'sessionHome'>,
): Promise<Message[]> {
  const home = homeOf(task);
  let written: string;
  try {
    written = await fs.promises.readFile(home.promptHistoryFile(), 'utf8');
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  // A session writes the folder it is in with its links resolved.
  const folder = await fs.promises
    .realpath(task.path)
    .catch(caughtAs('promptHistory.realpath', task.path));
  const lines = newestIn(written, folder, currentSessionId(task));
  return Promise.all(lines.map((line) => messageOf(home, line)));
}

/** The file holds every folder's prompts, tens of thousands of them, so only lines that name this one are parsed. */
function newestIn(written: string, folder: string, sessionId: string | null): PromptHistoryLine[] {
  const own: PromptHistoryLine[] = [];
  const others: PromptHistoryLine[] = [];
  const name = path.basename(folder);
  for (let end = written.length; end > 0 && own.length < MOST; ) {
    const start = written.lastIndexOf('\n', end - 1) + 1;
    const text = written.slice(start, end);
    end = start - 1;
    const line = text.includes(name) ? parsed(text) : null;
    if (!line || pathIn(folder, line.project) !== '') continue;
    (line.sessionId === sessionId ? own : others).push(line);
  }
  return [...own, ...others].slice(0, MOST);
}

function parsed(text: string): PromptHistoryLine | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // Still being written.
    return null;
  }
  const { line, findings } = checkPromptHistoryLine(raw);
  reportFindings('prompt-history', findings, claudeVersionFor());
  return line;
}

/** The prompt with its long pastes in place. One that is no longer kept leaves nothing: its placeholder would tell Claude nothing. */
async function messageOf(
  home: ClaudeHome,
  { display, pastedContents = {} }: PromptHistoryLine,
): Promise<Message> {
  const parts = await Promise.all(
    display.split(PLACEHOLDER).map(async (text, i): Promise<Message> => {
      const id = i % 2 ? /#(\d+)/.exec(text)![1]! : null;
      const paste = id === null ? undefined : pastedContents[id];
      if (!paste) return { text, pasted: [] };
      const content = paste.content ?? (await keptPaste(home, paste.contentHash)) ?? '';
      return { text: content, pasted: content ? [{ start: 0, end: content.length }] : [] };
    }),
  );
  return joined(parts, '');
}

async function keptPaste(home: ClaudeHome, hash: string | undefined): Promise<string | null> {
  if (!hash || !/^[\w-]+$/.test(hash)) return null;
  try {
    return await fs.promises.readFile(home.keptPasteFile(hash), 'utf8');
  } catch (err) {
    if (!isMissing(err)) caught('promptHistory.paste', err);
    return null;
  }
}
