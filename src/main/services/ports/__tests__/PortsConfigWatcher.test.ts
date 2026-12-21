import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';

// Only the app instance's test reaches these; the rest inject their own.
const defaults = vi.hoisted(() => ({
  db: { getListedProjects: vi.fn(), getProject: vi.fn(), getTasks: vi.fn() },
  setupTask: vi.fn(),
  broadcast: vi.fn(),
}));
vi.mock('@main/db', () => ({ databaseService: defaults.db }));
vi.mock('@main/utils/broadcast', () => ({ broadcast: defaults.broadcast }));
vi.mock('../taskPorts', () => ({
  setupTaskPorts: defaults.setupTask,
}));

import { PortsConfigWatcher } from '../PortsConfigWatcher';

const db = { projects: [] as unknown[], tasks: [] as unknown[] };
const setupTask = vi.fn<(args: { taskId: string }, errors: string[]) => void>();
const notify = vi.fn<(taskId: string) => void>();
let watcher: PortsConfigWatcher;

// Real timers + real fs.watch — the 2s debounce makes these tests slow by
// design; they cover arming/teardown semantics that only manifest through
// actual file events.
const DEBOUNCE_MARGIN_MS = 3500;

/**
 * Give a freshly armed fs.watch a beat before writing. Under full-suite load
 * macOS FSEvents can miss a write that lands in the same tick as the watch
 * registration, which reads as "no event" and fails the test.
 */
function settleWatch(): Promise<void> {
  return new Promise((r) => setTimeout(r, 250));
}

function waitForConfigEvent(taskId: string, timeoutMs = DEBOUNCE_MARGIN_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const handler = (payload: { taskId: string }) => {
      if (payload.taskId !== taskId) return;
      watcher.events.off('ports:config', handler);
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      watcher.events.off('ports:config', handler);
      resolve(false);
    }, timeoutMs);
    watcher.events.on('ports:config', handler);
  });
}

function waitForConfigError(
  taskId: string,
  timeoutMs = DEBOUNCE_MARGIN_MS,
): Promise<string[] | null> {
  return new Promise((resolve) => {
    const handler = (payload: { taskId: string; errors: string[] }) => {
      if (payload.taskId !== taskId) return;
      watcher.events.off('ports:configError', handler);
      clearTimeout(timer);
      resolve(payload.errors);
    };
    const timer = setTimeout(() => {
      watcher.events.off('ports:configError', handler);
      resolve(null);
    }, timeoutMs);
    watcher.events.on('ports:configError', handler);
  });
}

let worktree: string;

beforeEach(() => {
  worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-watcher-test-'));
  setupTask.mockReset();
  notify.mockReset();
  watcher = new PortsConfigWatcher({
    db: {
      getListedProjects: () => db.projects as never,
      getProject: (id: string) =>
        (db.projects as { id: string }[]).find((p) => p.id === id) as never,
      getTasks: (projectId: string) =>
        (db.tasks as { projectId: string }[]).filter((t) => t.projectId === projectId) as never,
    },
    setupTask,
    notify,
  });
});

afterEach(() => {
  watcher.dispose();
  db.projects = [];
  db.tasks = [];
  fs.rmSync(worktree, { recursive: true, force: true });
});

describe('PortsConfigWatcher lifecycle', () => {
  it('hears a ports.json written into a .dash/ that appeared after the watch began', async () => {
    watcher.watch('tA', worktree);
    await settleWatch();
    const wait = waitForConfigEvent('tA', 7000);
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    expect(await wait).toBe(true);
    expect(setupTask).toHaveBeenCalledWith({ taskId: 'tA', worktreePath: worktree }, []);
    expect(notify).toHaveBeenCalledWith('tA');
  }, 15_000);

  it('arms every live worktree task at startup, and no archived or in-place one', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    db.projects = [
      { id: 'p1', archivedAt: null },
      { id: 'p2', archivedAt: 'then' },
    ];
    db.tasks = [
      { id: 'live', projectId: 'p1', path: worktree, useWorktree: true, archivedAt: null },
      { id: 'archived', projectId: 'p1', path: worktree, useWorktree: true, archivedAt: 'then' },
      { id: 'inPlace', projectId: 'p1', path: worktree, useWorktree: false, archivedAt: null },
      { id: 'shelved', projectId: 'p2', path: worktree, useWorktree: true, archivedAt: null },
    ];
    watcher.start();
    await settleWatch();

    const heard: string[] = [];
    const handler = (payload: { taskId: string }) => heard.push(payload.taskId);
    watcher.events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    watcher.events.off('ports:config', handler);
    expect(heard).toEqual(['live']);
  }, 15_000);

  it("follows a restored or adopted task only while its project isn't archived, and none in the orchestrator's", async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    db.projects = [
      { id: 'p1', archivedAt: null },
      { id: 'p2', archivedAt: 'then' },
      { id: ORCHESTRATOR_PROJECT_ID, archivedAt: null },
    ];
    const task = { path: worktree, useWorktree: true, archivedAt: null };
    watcher.followTask({ ...task, id: 'live', projectId: 'p1' });
    watcher.followTask({ ...task, id: 'shelved', projectId: 'p2' });
    watcher.followTask({ ...task, id: 'builtIn', projectId: ORCHESTRATOR_PROJECT_ID });
    await settleWatch();

    const heard: string[] = [];
    const handler = (payload: { taskId: string }) => heard.push(payload.taskId);
    watcher.events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    watcher.events.off('ports:config', handler);
    expect(heard).toEqual(['live']);
  }, 15_000);

  it("the app instance follows the database's tasks, re-applies through the runtime and tells every window", async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    defaults.db.getListedProjects.mockReturnValue([{ id: 'p1', archivedAt: null }]);
    defaults.db.getTasks.mockReturnValue([
      { id: 'app', projectId: 'p1', path: worktree, useWorktree: true, archivedAt: null },
    ]);
    const app = new PortsConfigWatcher();
    try {
      app.start();
      await settleWatch();
      fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
      await vi.waitFor(
        () =>
          expect(defaults.broadcast).toHaveBeenCalledWith('ports:configChanged', { taskId: 'app' }),
        { timeout: 7000, interval: 200 },
      );
      expect(defaults.setupTask).toHaveBeenCalledWith(
        { taskId: 'app', worktreePath: worktree },
        [],
      );
    } finally {
      app.dispose();
    }
  }, 15_000);

  it('ignores other files in .dash/', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watcher.watch('tE', worktree);
    await settleWatch();
    const wait = waitForConfigEvent('tE', 2600);
    fs.writeFileSync(path.join(dashDir, 'config.json'), '{}');
    expect(await wait).toBe(false);
  }, 15_000);

  it('is idempotent: repeated calls emit one event per write', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watcher.watch('tB', worktree);
    watcher.watch('tB', worktree);
    watcher.watch('tB', worktree);
    await settleWatch();

    let count = 0;
    const handler = (payload: { taskId: string }) => {
      if (payload.taskId === 'tB') count++;
    };
    watcher.events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    watcher.events.off('ports:config', handler);
    expect(count).toBe(1);
  }, 15_000);

  it('routes setupTask validation errors to ports:configError (not ports:config)', async () => {
    setupTask.mockImplementationOnce((_args, errors) => {
      errors.push('ports[0].envVar must match /^[A-Z_]/');
    });
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watcher.watch('tD', worktree);
    await settleWatch();

    // The valid-config event must NOT also fire for the same (invalid) write.
    // Both emit synchronously after setupTask, so a flag is sufficient.
    let configFired = false;
    const configFlag = (p: { taskId: string }) => {
      if (p.taskId === 'tD') configFired = true;
    };
    watcher.events.on('ports:config', configFlag);

    const errPromise = waitForConfigError('tD', 7000);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[{"label":"x"}]}');
    expect(await errPromise).toEqual(['ports[0].envVar must match /^[A-Z_]/']);
    watcher.events.off('ports:config', configFlag);
    expect(configFired).toBe(false);
  }, 15_000);

  it('retiring closes the watch for good: a later watch call arms nothing', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watcher.watch('tC', worktree);
    watcher.retire('tC');
    watcher.watch('tC', worktree);

    const wait = waitForConfigEvent('tC', 2600);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    expect(await wait).toBe(false);

    // Retiring is idempotent.
    watcher.retire('tC');
    watcher.retire('tC');
  }, 15_000);

  it('closes every watch at stop', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watcher.watch('tF', worktree);
    watcher.watch('tG', worktree);
    watcher.dispose();

    const heard: string[] = [];
    const handler = (payload: { taskId: string }) => heard.push(payload.taskId);
    watcher.events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    watcher.events.off('ports:config', handler);
    expect(heard).toEqual([]);
  }, 15_000);

  it('watches nothing once disposed, so a hold during quit opens no watch', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watcher.dispose();
    watcher.watch('tH', worktree);
    await settleWatch();
    const wait = waitForConfigEvent('tH', 2600);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    expect(await wait).toBe(false);
  }, 15_000);
});
