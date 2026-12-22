import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const dirs = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => dirs.userData, getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
}));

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
function addTask({ db, claudeProjectDir }: Dash, name: string) {
  db.sqlite()
    .prepare(`INSERT OR IGNORE INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`)
    .run();
  const folder = path.join(root, 'worktrees', name);
  const task = db.saveTask({ projectId: 'p1', branch: name, name, path: folder });
  db.noteTaskSession(task.id, `session-${name}`);
  const dir = claudeProjectDir(folder);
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
    const started = Date.now();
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
  ])('takes in a transcript changed %s', async (_, offset) => {
    const before = await startDash();
    const task = await currentTask(before, 'a');
    append(task.transcript, 20);
    setMtime(task.transcript, readAt(before, task.id) + offset);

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

  it('is not written when the quit comes while its transcripts are checked', async () => {
    const task = await currentTask(await startDash(), 'a');
    append(task.transcript, 20);

    const dash = await startDash();
    const backfill = dash.tokenStatsService.backfillPending();
    dash.disposeClaude();
    await backfill;

    expect(total(dash, task.id)).toBe(100);
  });
});
