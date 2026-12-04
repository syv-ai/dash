import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Real HTTP path through HookServer: the request a session's statusLine makes.
// Only electron and the DB are faked. (Harness adapted from #191.)
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hookserver-test' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));

const drift = vi.hoisted(() => ({ reportFindings: vi.fn() }));
vi.mock('@main/claudeContract/driftReporter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@main/claudeContract/driftReporter')>()),
  reportFindings: drift.reportFindings,
}));

const TASKS = [
  { id: 'root', path: '/p' },
  { id: 'wt', path: '/p/.claude/worktrees/wt' },
  { id: 'dk', path: '/p/.claude/worktrees/æble' },
  // Three tasks with no branch in one plain folder.
  { id: 'plain-a', path: '/plain' },
  { id: 'plain-b', path: '/plain' },
  { id: 'plain-c', path: '/plain' },
];

// `where(eq(column, value))` → the tasks whose path or id is `value`.
vi.mock('drizzle-orm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('drizzle-orm')>()),
  eq: (_column: unknown, value: unknown) => ({ value }),
}));
vi.mock('@main/db/client', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: ({ value }: { value: string }) => ({
          get: () => TASKS.find((t) => t.path === value || t.id === value),
          all: () => TASKS.filter((t) => t.path === value || t.id === value),
        }),
      }),
    }),
  }),
}));

import { hookServer } from '../HookServer';
import { noopHookPorts } from '../hookPorts';
import { contextUsageService } from '../ContextUsageService';
import { writeHookSettings } from '../hookSettings';

let port = 0;
const postContext = (ptyId: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}/hook/context?ptyId=${ptyId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

/** Run the statusLine command `taskId`'s settings file holds, under sh, as Claude Code would. */
async function runStatusLine(
  taskId: string,
  env: Record<string, string>,
  body: unknown,
): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-statusline-'));
  try {
    expect(writeHookSettings(dir, taskId)).toMatchObject({ ok: true });
    const settings = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8'),
    );
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        'sh',
        ['-c', settings.statusLine.command],
        { env: { PATH: process.env.PATH, ...env } },
        (err) => (err ? reject(err) : resolve()),
      );
      child.stdin!.end(JSON.stringify(body));
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const report = (dir: string) => ({
  workspace: { project_dir: dir },
  cwd: dir,
  context_window: { context_window_size: 1000, used_percentage: 25 },
});

describe('HookServer statusLine routing', () => {
  const update = vi.spyOn(contextUsageService, 'updateFromStatusLine');
  let live = (id: string) => TASKS.some((t) => t.id === id);

  beforeAll(async () => {
    hookServer.setPtyValidator((id) => live(id));
    hookServer.connect(noopHookPorts());
    port = await hookServer.start();
  });
  afterAll(() => hookServer.stop());
  beforeEach(() => {
    update.mockClear();
    live = (id) => TASKS.some((t) => t.id === id);
  });

  it("credits the root's status line, run in a worktree session, to the worktree task", async () => {
    const res = await postContext('root', report('/p/.claude/worktrees/wt'));
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![0]).toBe('wt');
  });

  it("keeps the root session's own report on the root task", async () => {
    await postContext('root', report('/p'));
    expect(update.mock.calls[0]![0]).toBe('root');
  });

  it('uses the URL id for a folder no task has (e.g. a non-task worktree)', async () => {
    await postContext('root', report('/p/.claude/worktrees/subagent'));
    expect(update.mock.calls[0]![0]).toBe('root');
  });

  it('credits each report in a shared folder to the task its URL names', async () => {
    for (const id of ['plain-a', 'plain-b', 'plain-c']) await postContext(id, report('/plain'));
    expect(update.mock.calls.map((c) => c[0])).toEqual(['plain-a', 'plain-b', 'plain-c']);
  });

  it("keeps a session that entered another task's folder on the task it started in", async () => {
    // workspace.project_dir follows the session; CLAUDE_PROJECT_DIR (the header) stays.
    await postContext('wt', report('/p'), { 'X-Dash-Session-Dir': '/p/.claude/worktrees/wt' });
    expect(update.mock.calls.map((c) => c[0])).toEqual(['wt']);
  });

  it.skipIf(process.platform === 'win32')(
    "routes the real statusLine command by the session's start folder, non-ASCII and all",
    async () => {
      // The root's statusLine, in a session started in æble that is now in the
      // root's folder, with no DASH_TASK_ID: only the start folder names dk.
      await runStatusLine(
        'root',
        { CLAUDE_PROJECT_DIR: '/p/.claude/worktrees/æble' },
        report('/p'),
      );
      expect(update.mock.calls.map((c) => c[0])).toEqual(['dk']);
    },
  );

  it('reports drift when the statusLine arrives without its start folder, and still routes', async () => {
    const startFolderDrift = () =>
      drift.reportFindings.mock.calls
        .filter(([source]) => source === 'statusline')
        .flatMap(([, findings]) => findings)
        .filter((f: { path: string }) => f.path === 'env.CLAUDE_PROJECT_DIR');
    // observeContract reports on the turn after the response.
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    drift.reportFindings.mockClear();
    await postContext('wt', report('/p'), { 'X-Dash-Session-Dir': '/p/.claude/worktrees/wt' });
    await settle();
    expect(startFolderDrift()).toEqual([]);

    await postContext('root', report('/p/.claude/worktrees/wt'));
    await settle();
    expect(startFolderDrift()).toEqual([{ kind: 'missing-field', path: 'env.CLAUDE_PROJECT_DIR' }]);
    expect(update.mock.calls.map((c) => c[0])).toEqual(['wt', 'wt']);
  });

  it('drops a report for a worktree task without a live pty, rather than credit the root', async () => {
    live = (id) => id === 'root';
    const res = await postContext('root', report('/p/.claude/worktrees/wt'));
    expect(res.status).toBe(200);
    expect(update).not.toHaveBeenCalled();
  });
});
