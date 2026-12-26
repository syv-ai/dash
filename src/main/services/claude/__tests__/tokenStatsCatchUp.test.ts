import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const dirs = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => dirs.userData, getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
}));
import '../index';

type Db = typeof import('@main/db').databaseService;

let root: string;
let db: Db | undefined;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-token-catch-up-'));
  dirs.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  db?.close();
  db = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Dash started (again) on the same database, with nothing in memory. */
async function startDash() {
  db?.close();
  vi.resetModules();
  const { databaseService } = await import('@main/db');
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  db = databaseService;
  return { db: databaseService, ...(await import('../index')) };
}
type Dash = Awaited<ReturnType<typeof startDash>>;

/** A task in a folder that doesn't exist, as one whose worktree is gone, with one recorded session. */
function addTask({ db, DEFAULT_HOME }: Dash, name: string) {
  db.sqlite()
    .prepare(`INSERT OR IGNORE INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`)
    .run();
  const folder = path.join(root, 'worktrees', name);
  const task = db.saveTask({ projectId: 'p1', branch: name, name, path: folder });
  db.noteTaskSession(task.id, `session-${name}`);
  const dir = DEFAULT_HOME.projectDir(folder);
  return {
    id: task.id,
    transcript: path.join(dir, `session-${name}.jsonl`),
    subagent: path.join(dir, `session-${name}`, 'subagents', 'agent-a.jsonl'),
  };
}

let request = 0;
/** One answer of `tokens` tokens, appended to a transcript. */
function append(file: string, tokens: number) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const id = ++request;
  const line = {
    uuid: `u${id}`,
    type: 'assistant',
    timestamp: '2026-01-01T00:00:00Z',
    requestId: `r${id}`,
    message: {
      role: 'assistant',
      content: [],
      model: 'claude-sonnet-4-6',
      usage: { input_tokens: tokens, output_tokens: 0 },
    },
  };
  fs.appendFileSync(file, JSON.stringify(line) + '\n');
}

const setMtime = (file: string, ms: number) => fs.utimesSync(file, ms / 1000, ms / 1000);
const total = (dash: Dash, id: string) => dash.db.getTask(id)!.totalTokens;
const readAt = (dash: Dash, id: string) => Date.parse(dash.db.getTask(id)!.tokensBackfilledAt!);

const HOUR = 3_600_000;

/** A task whose total is current: 100 tokens, its transcript an hour older than the read. */
async function currentTask(dash: Dash, name: string) {
  const task = addTask(dash, name);
  append(task.transcript, 100);
  setMtime(task.transcript, Date.now() - HOUR);
  await dash.tokenStatsService.recomputeForTask(task.id);
  expect(total(dash, task.id)).toBe(100);
  return task;
}

describe("a task's token total at boot", () => {
  it('takes in a turn that ended while Dash was closed', async () => {
    const task = await currentTask(await startDash(), 'a');
    append(task.transcript, 20);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  it("takes in a subagent's transcript that alone changed", async () => {
    const task = await currentTask(await startDash(), 'a');
    append(task.subagent, 7);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(107);
  });

  it('takes in the turn whose recompute the quit cut off', async () => {
    const before = await startDash();
    const task = await currentTask(before, 'a');
    append(task.transcript, 20);
    const cutOff = before.tokenStatsService.recomputeForTask(task.id);
    before.disposeClaude();
    await cutOff;
    expect(total(before, task.id)).toBe(100);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  it('takes in a line appended while the transcripts were being read', async () => {
    const before = await startDash();
    const task = addTask(before, 'a');
    append(task.transcript, 100);
    // The clock moves on a minute during the read, and the line lands within it.
    // An hour ago, so a stamp taken after the read is no future one to the next boot.
    const started = Date.now() - HOUR;
    vi.useFakeTimers({ toFake: ['Date'], now: started });
    const reading = before.tokenStatsService.recomputeForTask(task.id);
    vi.setSystemTime(started + 60_000);
    await reading;
    vi.useRealTimers();
    append(task.transcript, 20);
    setMtime(task.transcript, started + 30_000);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  it.each([
    ['at the very moment the read started', 0],
    ['a tick before it, as a coarse file clock stamps a later write', -10],
    ['in the same whole second, on a file system that keeps no finer', -650],
  ])('takes in a transcript changed %s', async (_, offset) => {
    const before = await startDash();
    const task = await currentTask(before, 'a');
    append(task.transcript, 20);
    const read = Math.floor(Date.now() / 1000) * 1000 - HOUR + 650;
    before.db.recordTokenRead(task.id, new Map(), new Date(read));
    setMtime(task.transcript, read + offset);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  it("takes in an archived task's last turn", async () => {
    const before = await startDash();
    const task = await currentTask(before, 'a');
    before.db.archiveTask(task.id);
    append(task.transcript, 20);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  it('is left alone when no transcript changed since, or none is left', async () => {
    const before = await startDash();
    const unchanged = await currentTask(before, 'a');
    const gone = await currentTask(before, 'b');
    fs.rmSync(path.dirname(gone.transcript), { recursive: true });
    const stamps = [unchanged, gone].map((t) => readAt(before, t.id));

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect([unchanged, gone].map((t) => total(dash, t.id))).toEqual([100, 100]);
    expect([unchanged, gone].map((t) => readAt(dash, t.id))).toEqual(stamps);
  });

  /** A task whose total holds two sessions (1000 and 100 tokens), the older one's transcripts since cleaned up. */
  async function withCleanedUpSession(dash: Dash) {
    const task = addTask(dash, 'a');
    const old = path.join(path.dirname(task.transcript), 'session-old.jsonl');
    dash.db.noteTaskSession(task.id, 'session-old');
    append(old, 1000);
    append(task.transcript, 100);
    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(total(dash, task.id)).toBe(1100);
    fs.rmSync(old);
    return task;
  }

  it('keeps a cleaned-up session and adds what the others gained', async () => {
    const dash = await startDash();
    const task = await withCleanedUpSession(dash);
    const { totalCostUsd } = dash.db.getTask(task.id)!;

    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(dash.db.getTask(task.id)).toMatchObject({ totalTokens: 1100, totalCostUsd });

    append(task.transcript, 20);
    dash.db.noteTaskSession(task.id, 'session-new');
    append(path.join(path.dirname(task.transcript), 'session-new.jsonl'), 3);
    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(total(dash, task.id)).toBe(1123);
    expect(dash.db.getTask(task.id)!.totalCostUsd).toBeGreaterThan(totalCostUsd);
  });

  it("keeps a session whose own transcript went before its subagents'", async () => {
    const dash = await startDash();
    const task = addTask(dash, 'a');
    append(task.transcript, 100);
    append(task.subagent, 7);
    await dash.tokenStatsService.recomputeForTask(task.id);
    fs.rmSync(task.transcript);
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(107);
  });

  /** The database as the build before per-session totals left it. */
  function beforeSessionTotals({ db }: Dash) {
    db.sqlite().exec(`
      ALTER TABLE task_sessions DROP COLUMN total_tokens;
      ALTER TABLE task_sessions DROP COLUMN total_cost_usd;
      ALTER TABLE tasks DROP COLUMN earlier_tokens;
      ALTER TABLE tasks DROP COLUMN earlier_cost_usd;
      PRAGMA user_version = 1;
    `);
  }

  it('from before totals were per session keeps what cleaned-up sessions gave it, and grows on', async () => {
    const before = await startDash();
    const task = await withCleanedUpSession(before);
    const { totalCostUsd } = before.db.getTask(task.id)!;
    // Older than the read: only the migration has the boot pass read it again.
    setMtime(task.transcript, Date.now() - HOUR);
    beforeSessionTotals(before);

    const dash = await startDash();
    expect(dash.db.getTask(task.id)).toMatchObject({ totalTokens: 1100, totalCostUsd });
    await dash.tokenStatsService.backfillPending();
    expect(total(dash, task.id)).toBe(1100);
    expect(dash.db.getTask(task.id)!.totalCostUsd).toBeCloseTo(totalCostUsd, 10);

    append(task.transcript, 20);
    dash.db.noteTaskSession(task.id, 'session-new');
    append(path.join(path.dirname(task.transcript), 'session-new.jsonl'), 3);
    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(total(dash, task.id)).toBe(1123);
  });

  it('from before totals were per session takes in a turn it had not counted', async () => {
    const before = await startDash();
    const task = await currentTask(before, 'a');
    beforeSessionTotals(before);
    append(task.transcript, 20);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  /** The operating system failing a call on a file that is there. */
  const systemError = (code: string) =>
    Object.assign(new Error(code), { code, errno: -1, syscall: 'test' });

  /** A second session of the task's, its transcript as given beside the first. */
  function addSession(dash: Dash, task: { id: string; transcript: string }, text = '') {
    dash.db.noteTaskSession(task.id, 'session-second');
    const file = path.join(path.dirname(task.transcript), 'session-second.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  }

  /** `file` opens, and every read of it fails with `err`. */
  function failReads(file: string, err: Error) {
    const open = fs.promises.open;
    return vi.spyOn(fs.promises, 'open').mockImplementation((async (f: string) => {
      const handle = await open(f, 'r');
      if (f === file) handle.read = () => Promise.reject(err);
      return handle;
    }) as never);
  }

  /** Fails the calls on `file` as each kind of passing failure does. */
  const passing = {
    'cannot be opened': (file: string) => {
      const open = fs.promises.open;
      return vi.spyOn(fs.promises, 'open').mockImplementation((async (f: string) => {
        if (f === file) throw systemError('EMFILE');
        return open(f, 'r');
      }) as never);
    },
    'opens but cannot be read': (file: string) => failReads(file, systemError('EIO')),
    'is in a folder that cannot be listed': (file: string) => {
      const readdir = fs.promises.readdir;
      const own = file.replace(/\.jsonl$/, '');
      return vi.spyOn(fs.promises, 'readdir').mockImplementation((async (f: string) => {
        if (f === own) throw systemError('EACCES');
        return readdir(f, { recursive: true });
      }) as never);
    },
  };

  it.each(Object.keys(passing) as (keyof typeof passing)[])(
    'counts the rest beside a transcript that %s, and that one at the next boot',
    async (failure) => {
      let dash = await startDash();
      const task = addTask(dash, 'a');
      append(task.transcript, 100);
      const second = addSession(dash, task);
      const inFolder = failure === 'is in a folder that cannot be listed';
      append(inFolder ? second.replace(/\.jsonl$/, '/subagents/agent-b.jsonl') : second, 20);
      const failing = passing[failure](second);
      const faults = vi.spyOn(console, 'error').mockImplementation(() => {});
      await dash.tokenStatsService.backfillPending();
      const left = inFolder ? second.replace(/\.jsonl$/, '') : second;
      expect(faults.mock.calls).toEqual([
        [expect.stringContaining(left), expect.objectContaining({ syscall: 'test' })],
      ]);
      expect(dash.db.getTask(task.id)).toMatchObject({
        totalTokens: 100,
        tokensBackfilledAt: null,
      });
      failing.mockRestore();

      dash = await startDash();
      await dash.tokenStatsService.backfillPending();
      expect(total(dash, task.id)).toBe(120);
    },
  );

  it('keeps a session that cannot be read now, beside one that grew', async () => {
    const dash = await startDash();
    const task = await currentTask(dash, 'a');
    const second = addSession(dash, task);
    append(second, 20);
    append(second.replace(/\.jsonl$/, '/subagents/agent-b.jsonl'), 5);
    await dash.tokenStatsService.recomputeForTask(task.id);
    append(task.transcript, 3);
    passing['cannot be opened'](second);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(128);
  });

  /** The task's session `id`: its transcript, recorded as the task's. */
  function sessionOf(dash: Dash, task: { id: string; transcript: string }, id: string) {
    dash.db.noteTaskSession(task.id, id);
    return path.join(path.dirname(task.transcript), `${id}.jsonl`);
  }

  /** Branch a session as Claude Code does: its lines copied, each naming the session it was asked in. */
  function branch(from: string, to: string) {
    const lines = fs.readFileSync(from, 'utf8').trimEnd().split('\n');
    const copies = lines.map((line) =>
      JSON.stringify({ requestSessionId: path.basename(from, '.jsonl'), ...JSON.parse(line) }),
    );
    fs.writeFileSync(to, copies.join('\n') + '\n');
  }

  it('counts a request once when a branch is cleaned up before the session it came from', async () => {
    const dash = await startDash();
    const task = addTask(dash, 'a');
    append(task.transcript, 100);
    const copy = sessionOf(dash, task, 'session-branch');
    branch(task.transcript, copy);
    append(copy, 10);
    append(task.transcript, 3);
    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(total(dash, task.id)).toBe(113);
    fs.rmSync(copy);
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(113);
  });

  it('counts a request once when the branch was recorded first and its origin is cleaned up', async () => {
    const dash = await startDash();
    const task = addTask(dash, 'a');
    const origin = sessionOf(dash, task, 'session-origin');
    append(origin, 100);
    branch(origin, task.transcript);
    append(task.transcript, 10);
    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(total(dash, task.id)).toBe(110);
    fs.rmSync(origin);
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(110);
  });

  it("counts a session's requests while its new branch can't be read whole", async () => {
    const dash = await startDash();
    const task = addTask(dash, 'a');
    append(task.transcript, 100);
    const copy = sessionOf(dash, task, 'session-branch');
    branch(task.transcript, copy);
    passing['is in a folder that cannot be listed'](copy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(100);
  });

  it("counts a request once while a branch it was counted beside can't be opened", async () => {
    const dash = await startDash();
    const task = addTask(dash, 'a');
    append(task.transcript, 100);
    const copy = sessionOf(dash, task, 'session-branch');
    branch(task.transcript, copy);
    append(copy, 10);
    await dash.tokenStatsService.recomputeForTask(task.id);
    expect(total(dash, task.id)).toBe(110);
    passing['cannot be opened'](copy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(110);
  });

  it('keeps its earlier stamp when a read could not finish', async () => {
    const dash = await startDash();
    const task = await currentTask(dash, 'a');
    const stamp = readAt(dash, task.id);
    append(task.transcript, 20);
    const failing = passing['cannot be opened'](task.transcript);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    await dash.tokenStatsService.recomputeForTask(task.id);
    failing.mockRestore();
    expect(total(dash, task.id)).toBe(100);
    expect(readAt(dash, task.id)).toBe(stamp);
  });

  it('is current without a transcript too large to read', async () => {
    const faults = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dash = await startDash();
    const task = addTask(dash, 'a');
    append(task.transcript, 100);
    const file = addSession(dash, task);
    append(file, 20);
    // As `buffer.toString()` fails past V8's longest string: no system call to blame.
    const tooLong = Object.assign(new Error('too long'), { code: 'ERR_STRING_TOO_LONG' });
    failReads(file, tooLong);
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(100);
    expect(readAt(dash, task.id)).toBeGreaterThan(0);
    expect(faults.mock.calls).toEqual([[expect.stringContaining(file), tooLong]]);
  });

  it.each([
    ['content that is an object', { content: {} }],
    ['content that holds null', { content: [null] }],
    ['a model that is no string', { content: [], model: 5, usage: { input_tokens: 0 } }],
  ])('counts the turns before and after a line with %s', async (_, message) => {
    const dash = await startDash();
    const task = addTask(dash, 'a');
    append(task.transcript, 100);
    await dash.tokenStatsService.recomputeForTask(task.id);
    const odd = { uuid: 'odd', type: 'assistant', requestId: 'odd', message };
    fs.appendFileSync(task.transcript, JSON.stringify(odd) + '\n');
    append(task.transcript, 50);
    append(task.transcript, 70);
    await dash.tokenStatsService.recomputeForTask(task.id);

    expect(total(dash, task.id)).toBe(220);
  });

  it('takes in a change its stamp hides, made while the clock was ahead', async () => {
    const before = await startDash();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 24 * HOUR });
    const task = addTask(before, 'a');
    append(task.transcript, 100);
    await before.tokenStatsService.recomputeForTask(task.id);
    vi.useRealTimers();
    append(task.transcript, 20);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(total(dash, task.id)).toBe(120);
  });

  it("is not read again for a turn whose last line landed just before its hook's read", async () => {
    const before = await startDash();
    const task = await currentTask(before, 'a');
    const stamp = readAt(before, task.id);
    setMtime(task.transcript, Math.floor(stamp / 1000) * 1000 - 970);
    before.db.recordTokenRead(task.id, new Map(), new Date(Math.floor(stamp / 1000) * 1000 - 935));
    const read = readAt(before, task.id);

    const dash = await startDash();
    await dash.tokenStatsService.backfillPending();

    expect(readAt(dash, task.id)).toBe(read);
  });

  it('is not written when the quit comes while its transcripts are checked', async () => {
    const task = await currentTask(await startDash(), 'a');
    append(task.transcript, 20);

    const dash = await startDash();
    const backfill = dash.tokenStatsService.backfillPending();
    dash.disposeClaude();
    await backfill;

    expect(total(dash, task.id)).toBe(100);
  });

  it("has no further transcript opened once the quit comes, its own or a queued task's", async () => {
    const dash = await startDash();
    const first = addTask(dash, 'a');
    const second = addTask(dash, 'b');
    append(first.transcript, 100);
    append(first.subagent, 7);
    append(second.transcript, 100);
    const open = fs.promises.open;
    const opened: string[] = [];
    let letThrough = () => {};
    const gated = vi.spyOn(fs.promises, 'open').mockImplementation((async (file: string) => {
      opened.push(file);
      await new Promise<void>((resolve) => (letThrough = resolve));
      return open(file, 'r');
    }) as never);
    const reads = [first, second].map((t) => dash.tokenStatsService.recomputeForTask(t.id));
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    dash.disposeClaude();
    letThrough();
    await Promise.race([Promise.all(reads), vi.waitFor(() => expect(opened.length).toBe(2))]);
    gated.mockRestore();

    expect(opened).toEqual([first.transcript]);
  });
});
