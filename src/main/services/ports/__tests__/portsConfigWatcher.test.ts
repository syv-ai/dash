import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../WorkspacePortsRuntime', () => ({
  WorkspacePortsRuntime: { setupTask: vi.fn(() => []) },
}));
const db = vi.hoisted(() => ({ projects: [] as unknown[], tasks: [] as unknown[] }));
vi.mock('@main/db', () => ({
  DatabaseService: {
    getProjects: () => db.projects,
    getTasks: (projectId: string) =>
      (db.tasks as { projectId: string }[]).filter((t) => t.projectId === projectId),
  },
}));

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  portsConfigEvents as events,
  startPortsConfigWatches,
  retirePortsConfigWatch,
  stopPortsConfigWatches,
  watchPortsConfig,
} from '../portsConfigWatcher';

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
      events.off('ports:config', handler);
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      events.off('ports:config', handler);
      resolve(false);
    }, timeoutMs);
    events.on('ports:config', handler);
  });
}

function waitForConfigError(
  taskId: string,
  timeoutMs = DEBOUNCE_MARGIN_MS,
): Promise<string[] | null> {
  return new Promise((resolve) => {
    const handler = (payload: { taskId: string; errors: string[] }) => {
      if (payload.taskId !== taskId) return;
      events.off('ports:configError', handler);
      clearTimeout(timer);
      resolve(payload.errors);
    };
    const timer = setTimeout(() => {
      events.off('ports:configError', handler);
      resolve(null);
    }, timeoutMs);
    events.on('ports:configError', handler);
  });
}

let worktree: string;

beforeEach(() => {
  worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-watcher-test-'));
});

afterEach(() => {
  stopPortsConfigWatches();
  db.projects = [];
  db.tasks = [];
  fs.rmSync(worktree, { recursive: true, force: true });
});

describe('portsConfigWatcher lifecycle', () => {
  it('hears a ports.json written into a .dash/ that appeared after the watch began', async () => {
    watchPortsConfig('tA', worktree);
    await settleWatch();
    const wait = waitForConfigEvent('tA', 7000);
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    expect(await wait).toBe(true);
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
    startPortsConfigWatches();
    await settleWatch();

    const heard: string[] = [];
    const handler = (payload: { taskId: string }) => heard.push(payload.taskId);
    events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    events.off('ports:config', handler);
    expect(heard).toEqual(['live']);
  }, 15_000);

  it('ignores other files in .dash/', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watchPortsConfig('tE', worktree);
    await settleWatch();
    const wait = waitForConfigEvent('tE', 2600);
    fs.writeFileSync(path.join(dashDir, 'config.json'), '{}');
    expect(await wait).toBe(false);
  }, 15_000);

  it('is idempotent: repeated calls emit one event per write', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watchPortsConfig('tB', worktree);
    watchPortsConfig('tB', worktree);
    watchPortsConfig('tB', worktree);
    await settleWatch();

    let count = 0;
    const handler = (payload: { taskId: string }) => {
      if (payload.taskId === 'tB') count++;
    };
    events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    events.off('ports:config', handler);
    expect(count).toBe(1);
  }, 15_000);

  it('routes setupTask validation errors to ports:configError (not ports:config)', async () => {
    const { WorkspacePortsRuntime } = await import('../WorkspacePortsRuntime');
    (WorkspacePortsRuntime.setupTask as ReturnType<typeof vi.fn>).mockImplementationOnce(
      (_args: unknown, errors?: string[]) => {
        errors?.push('ports[0].envVar must match /^[A-Z_]/');
        return [];
      },
    );
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watchPortsConfig('tD', worktree);
    await settleWatch();

    // The valid-config event must NOT also fire for the same (invalid) write.
    // Both emit synchronously after setupTask, so a flag is sufficient.
    let configFired = false;
    const configFlag = (p: { taskId: string }) => {
      if (p.taskId === 'tD') configFired = true;
    };
    events.on('ports:config', configFlag);

    const errPromise = waitForConfigError('tD', 7000);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[{"label":"x"}]}');
    expect(await errPromise).toEqual(['ports[0].envVar must match /^[A-Z_]/']);
    events.off('ports:config', configFlag);
    expect(configFired).toBe(false);
  }, 15_000);

  it('retiring closes the watch for good: a later watch call arms nothing', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watchPortsConfig('tC', worktree);
    retirePortsConfigWatch('tC');
    watchPortsConfig('tC', worktree);

    const wait = waitForConfigEvent('tC', 2600);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    expect(await wait).toBe(false);

    // Retiring is idempotent.
    retirePortsConfigWatch('tC');
    retirePortsConfigWatch('tC');
  }, 15_000);

  it('closes every watch at stop', async () => {
    const dashDir = path.join(worktree, '.dash');
    fs.mkdirSync(dashDir);
    watchPortsConfig('tF', worktree);
    watchPortsConfig('tG', worktree);
    stopPortsConfigWatches();

    const heard: string[] = [];
    const handler = (payload: { taskId: string }) => heard.push(payload.taskId);
    events.on('ports:config', handler);
    fs.writeFileSync(path.join(dashDir, 'ports.json'), '{"ports":[]}');
    await new Promise((r) => setTimeout(r, DEBOUNCE_MARGIN_MS));
    events.off('ports:config', handler);
    expect(heard).toEqual([]);
  }, 15_000);
});
