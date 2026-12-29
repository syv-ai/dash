import { once } from 'events';
import * as fs from 'fs';
import * as readline from 'readline';
import { z } from 'zod';
import { lineSchema, QUEUED_MESSAGE, textOf } from './line';

/** A line that can tell of a prompt; one of the queue's has no uuid. */
const recordSchema = lineSchema.partial({ uuid: true }).extend({
  operation: z.string().optional().catch(undefined),
});

const MENTIONS = [`"${QUEUED_MESSAGE}"`, '"queue-operation"', '"user"', '"informational"'];

/**
 * What a session's transcript says of the prompt it was given at its start, at
 * `since` (epoch ms): `read` once a person's message is there from then on, as
 * that prompt is the first one; `unsure` while it waits behind work of the
 * session's own, or where Claude Code said something itself, as it does in place
 * of a message it didn't take (an unknown command, a hook's block); else `none`.
 * What it writes as it resumes a conversation, or for a background command that
 * ended, is none of these (seen live, 2.1.358). Rejects when the file can't be read.
 */
export async function promptRecord(
  file: string,
  prompt: { text: string; since: number },
): Promise<'read' | 'unsure' | 'none'> {
  const input = fs.createReadStream(file, 'utf8');
  let isUnsure = false;
  try {
    for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
      // A long conversation is mostly from before, and some of its lines are megabytes: no parse for those.
      if (!MENTIONS.some((mention) => line.includes(mention))) continue;
      if (!namesTimeSince(line, prompt.since)) continue;
      const said = recordOf(line);
      if (!said || !(Date.parse(said.timestamp ?? '') >= prompt.since)) continue;
      if (said.type === 'queue-operation') {
        isUnsure ||= said.operation === 'enqueue' && said.content === prompt.text;
      } else if (said.type === 'system') {
        isUnsure ||= said.subtype === 'informational';
      } else if (isMessage(said) || isTakenFromQueue(said, prompt.text)) {
        return 'read';
      }
    }
  } finally {
    input.destroy();
    // On Windows the file, and its folder, can't be deleted before it has closed.
    if (!input.closed) await once(input, 'close');
  }
  return isUnsure ? 'unsure' : 'none';
}

function namesTimeSince(line: string, since: number): boolean {
  for (const [, at] of line.matchAll(/"timestamp":"([^"]+)"/g)) {
    if (Date.parse(at!) >= since) return true;
  }
  return false;
}

type Entry = z.output<typeof recordSchema>;

/** Undefined for a line still being written, or in a shape Dash doesn't know. */
function recordOf(line: string): Entry | undefined {
  try {
    return recordSchema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

/** A person's message. An older Claude Code names no origin; a tool's result has no text of its own. */
function isMessage({ type, origin, isMeta, isSidechain, isCompactSummary, message }: Entry) {
  if (type !== 'user' || isSidechain || isCompactSummary) return false;
  if (origin) return origin.kind === 'human';
  return !isMeta && message !== undefined && textOf(message.content).trim() !== '';
}

const isTakenFromQueue = ({ attachment }: Entry, text: string) =>
  attachment?.type === QUEUED_MESSAGE &&
  attachment.prompt !== undefined &&
  textOf(attachment.prompt).trim() === text.trim();
