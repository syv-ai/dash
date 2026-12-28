import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const m = vi.hoisted(() => ({ userData: '', listing: '[]' }));
vi.mock('electron', () => ({
  app: {
    getPath: () => m.userData,
    getLocale: () => 'en-US',
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: {},
}));
import '../SupervisorService';
vi.mock('@main/utils/cliExec', () => ({
  execCli: async () => ({ stdout: m.listing, stderr: '' }),
}));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
}));

let root: string;
let close: (() => void) | undefined;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-token-listing-'));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
});

afterEach(() => {
  close?.();
  close = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Dash started (again) on the same database, with nothing in memory. */
async function startDash() {
  close?.();
  vi.resetModules();
  const { databaseService: db } = await import('@main/db');
  db.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  close = () => db.close();
  const { tokenStatsService, DEFAULT_HOME, disposeClaude } = await import('@main/services/claude');
  const { supervisorService } = await import('../SupervisorService');
  return { db, tokenStatsService, DEFAULT_HOME, disposeClaude, supervisorService };
}

/** A transcript of one answer of `tokens` tokens, last changed a minute ago. */
function transcript(file: string, tokens: number) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const usage = { input_tokens: tokens, output_tokens: 0 };
  const message = { role: 'assistant', content: [], model: 'claude-sonnet-4-6', usage };
  const line = { uuid: `u${tokens}`, type: 'assistant', requestId: `r${tokens}`, message };
  fs.writeFileSync(file, JSON.stringify(line) + '\n');
  const at = (Date.now() - 60_000) / 1000;
  fs.utimesSync(file, at, at);
}

/**
 * A task whose session A Dash knew, and whose job went on to session B (/clear)
 * while Dash was closed: this boot's pass has read A, and only the listing names B.
 */
async function bootWithUnknownSession({ current = 'a' as string | null } = {}) {
  const dash = await startDash();
  const folder = path.join(root, 'wt');
  dash.db
    .sqlite()
    .prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`)
    .run();
  const { id } = dash.db.saveTask({ projectId: 'p1', branch: 'b', name: 'a', path: folder });
  dash.db.setTaskSession(id, { jobId: 'j1', sessionId: 'a' });
  if (current === null) dash.db.setTaskSession(id, { jobId: 'j1', sessionId: null });
  transcript(path.join(dash.DEFAULT_HOME.projectDir(folder), 'a.jsonl'), 120);
  transcript(path.join(dash.DEFAULT_HOME.projectDir(folder), 'b.jsonl'), 500);
  m.listing = JSON.stringify([
    { id: 'j1', sessionId: 'b', cwd: folder, kind: 'background', pid: 1 },
  ]);
  await dash.tokenStatsService.backfillPending();
  expect(dash.db.getTask(id)!.totalTokens).toBe(120);
  return { dash, id };
}

describe('a session the listing names first', () => {
  it('has the task list read again, once', async () => {
    const { dash, id } = await bootWithUnknownSession({ current: null });
    const { onTaskSessionMoved } = await import('../taskSessions');
    const heard: string[] = [];
    onTaskSessionMoved((projectId) => heard.push(projectId));
    await dash.supervisorService.refresh('test');
    await dash.supervisorService.refresh('test');
    expect(heard).toEqual(['p1']);
    // The refresh leaves B being read, and Windows can't remove a folder with an open file.
    await vi.waitFor(() => expect(dash.db.getTask(id)!.totalTokens).toBe(620));
  });

  it.each([
    ['', 'a'],
    [', in a task with no current session', null],
  ])("is counted in its task's token total at once, after the boot pass%s", async (_, current) => {
    const { dash, id } = await bootWithUnknownSession({ current });
    await dash.supervisorService.refresh('test');
    await vi.waitFor(() => expect(dash.db.getTask(id)!.totalTokens).toBe(620));
  });

  it('is counted at the next boot when the quit cuts that read off', async () => {
    const { dash, id } = await bootWithUnknownSession();
    await dash.supervisorService.refresh('test');
    dash.disposeClaude();

    const next = await startDash();
    await next.tokenStatsService.backfillPending();
    expect(next.db.getTask(id)!.totalTokens).toBe(620);
  });

  it('is counted at the next boot when it was named during a read, and the quit cut off the one after', async () => {
    const { dash, id } = await bootWithUnknownSession();
    // Each transcript's read waits until the test lets it through.
    const open = fs.promises.open;
    const gates = new Map<string, () => void>();
    const gated = vi.spyOn(fs.promises, 'open').mockImplementation((async (file: string) => {
      await new Promise<void>((resolve) => gates.set(path.basename(file), resolve));
      return open(file, 'r');
    }) as never);
    const reading = dash.tokenStatsService.recomputeForTask(id);
    await vi.waitFor(() => expect(gates.has('a.jsonl')).toBe(true));
    const first = gates.get('a.jsonl')!;
    gates.clear();
    await dash.supervisorService.refresh('test');
    first();
    await vi.waitFor(() => expect(gates.has('a.jsonl')).toBe(true));
    dash.disposeClaude();
    gated.mockRestore();
    gates.get('a.jsonl')!();
    await reading;

    const next = await startDash();
    await next.tokenStatsService.backfillPending();
    expect(next.db.getTask(id)!.totalTokens).toBe(620);
  });
});
