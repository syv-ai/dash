import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConversationEntry } from '@shared/conversation/transcript';
import type { StoredTask } from '@shared/types';

const session = vi.hoisted(() => ({
  folders: [] as string[],
  hasConversation: () => false,
  noted: new Set<(taskId: string) => void>(),
}));
vi.mock('@main/services/claude', async (original) => ({
  ...(await original<typeof import('@main/services/claude')>()),
  sessionTranscriptPath: ({ sessionId }: StoredTask) => sessionId && fileOf(sessionId),
  taskTranscriptFolders: () => session.folders,
}));
vi.mock('@main/db', async (original) => ({
  ...(await original<typeof import('@main/db')>()),
  databaseService: { getTask: () => task },
}));
vi.mock('@main/services/session', () => ({
  hasConversation: () => session.hasConversation(),
  onTaskSessionNoted: (listener: (taskId: string) => void) => {
    session.noted.add(listener);
    return () => session.noted.delete(listener);
  },
}));

import { readConversation, watchConversation } from '../conversation';

/** The task as its row is now. */
let task: StoredTask;
let dir: string;
const fileOf = (sessionId: string) => path.join(dir, `${sessionId}.jsonl`);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-conversation-'));
  task = { id: 't1', jobId: 'job-1', sessionId: 's1' } as StoredTask;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const line = (n: number, text = `message ${n}`) =>
  `${JSON.stringify({ uuid: `u${n}`, parentUuid: n ? `u${n - 1}` : null, type: 'user', message: { content: text } })}\n`;
const write = (text: string) => fs.writeFileSync(fileOf('s1'), text);
const ids = (entries: ConversationEntry[] = []) => entries.map(({ id }) => id);
const read = (...range: Parameters<typeof readConversation>[1][]) =>
  readConversation(task, range[0] ?? { at: 'newest' });

it('is null before the session has written any', async () => {
  expect(await read()).toBeNull();
  task = { ...task, sessionId: null };
  expect(await read()).toBeNull();
});

it("says in session's words that the account's folder can't be read, not that nothing was said", async () => {
  const unreadable = vi.spyOn(session, 'hasConversation').mockImplementation(() => {
    throw new Error("can't read the folder");
  });
  await expect(read()).rejects.toThrow(/can't read the folder/);
  unreadable.mockRestore();
});

it('reads what was written since, a half-written line only once it is whole', async () => {
  const [half, rest] = [line(1).slice(0, 30), line(1).slice(30)];
  write(line(0) + half);
  const first = await read();
  expect(ids(first?.entries)).toEqual(['u0']);

  const after = { at: 'after', sessionId: 's1', offset: first!.end } as const;
  expect(await read(after)).toMatchObject({ entries: [], start: first!.end, end: first!.end });

  fs.appendFileSync(fileOf('s1'), rest + line(2));
  expect(ids((await read(after))?.entries)).toEqual(['u1', 'u2']);
});

it('pages back through a long one with no line lost or read twice', async () => {
  // Some longer than a chunk by themselves, and of characters a chunk can cut in two.
  const all = Array.from({ length: 150 }, (_, n) => line(n, 'æ'.repeat(n % 50 ? 3_000 : 300_000)));
  write(all.join(''));
  let page = await read();
  expect(page!.start).toBeGreaterThan(0);
  expect(page!.end).toBe(fs.statSync(fileOf('s1')).size);

  let pages = 1;
  const found = ids(page!.entries);
  while (page!.start > 0) {
    const { start } = page!;
    page = await read({ at: 'before', sessionId: 's1', offset: start });
    expect(page!.end).toBe(start);
    found.unshift(...ids(page!.entries));
    pages += 1;
  }
  expect(pages).toBeGreaterThan(1);
  expect(found).toEqual(all.map((_, n) => `u${n}`));
});

it('starts over at the newest in another session, or in a file shorter than was read', async () => {
  write(line(0));
  const newest = { sessionId: 's1', start: 0 };
  expect(await read({ at: 'after', sessionId: 's0', offset: 0 })).toMatchObject(newest);
  expect(await read({ at: 'after', sessionId: 's1', offset: 9_999 })).toMatchObject(newest);
});

it('answers with the newest stretch where too much was written since to read at once', async () => {
  write(line(0));
  const { end } = (await read())!;
  const long = Array.from({ length: 100 }, (_, n) => line(n + 1, 'a'.repeat(100_000)));
  fs.appendFileSync(fileOf('s1'), long.join(''));
  const page = await read({ at: 'after', sessionId: 's1', offset: end });
  expect(page!.start).toBeGreaterThan(end);
  expect(page).toEqual(await read());
});

it("goes on watching a transcript that moves to another worktree's folder", async () => {
  const [before, after] = ['a', 'b'].map((name) => path.join(dir, name)) as [string, string];
  for (const folder of [before, after]) fs.mkdirSync(folder);
  session.folders = [before];
  const onChange = vi.fn();
  const stop = watchConversation(task, onChange);
  try {
    session.folders = [after];
    for (const listener of session.noted) listener('t1');
    expect(onChange).toHaveBeenCalledTimes(1);
    onChange.mockClear();
    // On a busy machine the system's watch starts late, and is never told of a write before that.
    await vi.waitFor(
      () => {
        fs.appendFileSync(path.join(after, 's1.jsonl'), line(0));
        expect(onChange).toHaveBeenCalled();
      },
      { timeout: 15_000, interval: 300 },
    );
  } finally {
    stop();
  }
  expect(session.noted.size).toBe(0);
}, 20_000);

it('hears of a write to the transcript from the file itself, which is there at once', async () => {
  // Not the folder's own events, which come late or never where macOS is behind.
  session.folders = [];
  write(line(0));
  const onChange = vi.fn();
  const stop = watchConversation(task, onChange);
  try {
    // The watch starts with the event loop's next round.
    await new Promise((resolve) => setTimeout(resolve, 50));
    fs.appendFileSync(fileOf('s1'), line(1));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2_000 });
  } finally {
    stop();
  }
});

it("hears of the new session's transcript once the task has another job and session", async () => {
  session.folders = [];
  write(line(0));
  fs.writeFileSync(fileOf('s2'), line(0));
  const onChange = vi.fn();
  const stop = watchConversation(task, onChange);
  try {
    task = { ...task, jobId: 'job-2', sessionId: 's2' };
    for (const listener of session.noted) listener('t1');
    onChange.mockClear();
    // The watch starts with the event loop's next round.
    await new Promise((resolve) => setTimeout(resolve, 50));
    fs.appendFileSync(fileOf('s2'), line(1));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 2_000 });
  } finally {
    stop();
  }
});
