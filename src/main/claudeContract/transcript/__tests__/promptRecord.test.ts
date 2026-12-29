import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promptRecord } from '../promptRecord';

const GIVEN = Date.parse('2026-12-29T02:11:46.026Z');
const BEFORE = '2026-12-29T02:11:39.061Z';
const AFTER = '2026-12-29T02:11:54.230Z';
const TEXT = 'say "X"\none';

const user = (
  timestamp: string,
  content: unknown,
  extra: object = { origin: { kind: 'human' } },
) => ({
  type: 'user',
  uuid: 'u',
  timestamp,
  message: { role: 'user', content },
  ...extra,
});
const queued = (operation: string, content?: string) => ({
  type: 'queue-operation',
  operation,
  timestamp: AFTER,
  ...(content && { content }),
});
const attached = (prompt: string) => ({
  type: 'attachment',
  uuid: 'u',
  timestamp: AFTER,
  attachment: { type: 'queued_command', prompt },
});
const NOTIFICATION = '<task-notification>\n<task-id>b1</task-id>\n</task-notification>';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-prompt-record-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** What the transcript says, its last line cut short as one being written is. */
const recordIn = (...lines: object[]) => {
  const file = path.join(dir, 's.jsonl');
  const text = lines.map((line) => JSON.stringify(line)).join('\n');
  fs.writeFileSync(file, `${text}\n{"type":"user","timestamp":"${AFTER}","mess`);
  return promptRecord(file, { text: TEXT, since: GIVEN });
};

describe('promptRecord', () => {
  it.each([
    ['a message of the person’s', user(AFTER, TEXT)],
    [
      'one from a Claude Code that names no origin',
      user(AFTER, [{ type: 'text', text: TEXT }], {}),
    ],
    ['a command', user(AFTER, '<command-name>/alpha</command-name>')],
    ['one taken from the queue in the middle of a turn', attached(TEXT)],
  ])('is read once the transcript has %s since', async (_, line) => {
    expect(await recordIn(user(BEFORE, 'hi'), line)).toBe('read');
  });

  it('is none where the lines since are Claude Code’s own', async () => {
    const lines = [
      user(BEFORE, TEXT),
      {
        type: 'assistant',
        uuid: 'a',
        timestamp: AFTER,
        message: { content: [{ type: 'text', text: 'No response requested.' }] },
      },
      queued('enqueue', NOTIFICATION),
      queued('dequeue'),
      user(AFTER, NOTIFICATION, { origin: { kind: 'task-notification' } }),
      user(AFTER, [{ type: 'tool_result', tool_use_id: 't', content: TEXT }], {}),
      user(AFTER, 'Continue.', { isMeta: true }),
      attached(NOTIFICATION),
    ];
    expect(await recordIn(...lines)).toBe('none');
  });

  it('is unsure while it waits behind work of the session’s own', async () => {
    expect(await recordIn(queued('enqueue', TEXT))).toBe('unsure');
    expect(await recordIn(queued('enqueue', TEXT), user(AFTER, TEXT))).toBe('read');
  });

  it.each([
    'Unknown command: /nosuch',
    'UserPromptSubmit operation blocked by hook:\n[exit 2]: no\n\n\nOriginal prompt: say X',
  ])('is unsure where Claude Code answered it itself: %s', async (content) => {
    const line = { type: 'system', subtype: 'informational', uuid: 'i', isMeta: false, content };
    expect(await recordIn({ ...line, timestamp: AFTER })).toBe('unsure');
    expect(await recordIn({ ...line, timestamp: BEFORE })).toBe('none');
    expect(await recordIn({ ...line, timestamp: AFTER }, user(AFTER, TEXT))).toBe('read');
  });

  it('rejects on a file it can’t read', async () => {
    const file = path.join(dir, 'none.jsonl');
    await expect(promptRecord(file, { text: TEXT, since: GIVEN })).rejects.toThrow();
  });
});
