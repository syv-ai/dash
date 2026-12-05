import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFile } from 'child_process';

// Real HTTP path through HookServer: the request a session's statusLine makes.
// Only electron and the DB are faked. (Harness adapted from #191.)
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hookserver-test' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));

const TASKS = [
  { id: 'root', path: '/p' },
  { id: 'wt', path: '/p/.claude/worktrees/wt' },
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
import { buildTaskHooks } from '../taskHooks';

let port = 0;
const postContext = (ptyId: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}/hook/context?ptyId=${ptyId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** Run the task's statusLine command under sh, as Claude Code would. */
function runStatusLine(taskId: string, env: Record<string, string>, body: unknown): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(
      'sh',
      ['-c', buildTaskHooks(taskId).statusLine.command],
      { env: { PATH: process.env.PATH, ...env } },
      (err) => (err ? reject(err) : resolve()),
    );
    child.stdin!.end(JSON.stringify(body));
  });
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

  it("keeps a session that entered another task's folder on the task it started in", async () => {
    // workspace.project_dir and cwd follow the session; the id its own settings post doesn't.
    const res = await postContext('wt', report('/p'));
    expect(res.status).toBe(200);
    await postContext('root', report('/p/.claude/worktrees/wt'));
    expect(update.mock.calls.map((c) => c[0])).toEqual(['wt', 'root']);
  });

  it('credits each report in a shared folder to the task its URL names', async () => {
    for (const id of ['plain-a', 'plain-b', 'plain-c']) await postContext(id, report('/plain'));
    expect(update.mock.calls.map((c) => c[0])).toEqual(['plain-a', 'plain-b', 'plain-c']);
  });

  it.skipIf(process.platform === 'win32')(
    "posts the task's real statusLine command as that task, from any folder and any inherited env",
    async () => {
      await runStatusLine('wt', { DASH_TASK_ID: 'root', CLAUDE_PROJECT_DIR: '/p' }, report('/p'));
      expect(update.mock.calls.map((c) => c[0])).toEqual(['wt']);
    },
  );

  it('answers 404 for a task that has no session, and records nothing', async () => {
    live = (id) => id === 'root';
    const res = await postContext('wt', report('/p/.claude/worktrees/wt'));
    expect(res.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });
});
