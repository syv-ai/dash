import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Task } from '@shared/types';
import { PtyRegistry } from '../PtyRegistry';
import { TaskSessionService } from '../TaskSessionService';

// The lifecycle reaches the control API's per-task access through a port main.ts
// sets (setSessionAccess), never by importing control/; it syncs the skills itself.

const sup = vi.hoisted(() => ({
  find: vi.fn(async (_jobId: string): Promise<unknown> => null),
  dispatch: vi.fn(async (_opts: Record<string, unknown>) => ({
    jobId: 'job-new',
    sessionId: 'sess-new',
  })),
}));
vi.mock('../SupervisorService', () => ({
  DispatchError: class extends Error {},
  supervisorService: sup,
}));

const tasks = new Map<string, Task>();
/** The settings generation recorded for each task's job. */
const generations = vi.hoisted(() => new Map<string, number>());
vi.mock('@main/db/DatabaseService', () => ({
  DatabaseService: {
    getProjects: () => [],
    getTask: (id: string) => tasks.get(id),
    readTaskEnv: () => ({ env: {}, unreadable: [] }),
    isTaskShelved: () => false,
    setTaskSession: () => {},
    sharesTranscriptDir: () => false,
    setTaskSettingsGeneration: (id: string, generation: number) => generations.set(id, generation),
    getTaskSessions: () => [],
    getTasksWithSessions: () => [],
  },
}));
vi.mock('@main/services/claude/legacyFolderHooks', () => ({
  removeLegacyFolderHooks: () => {},
}));
vi.mock('@main/services/claude/taskHooks', () => ({
  taskContextHook: () => ({ type: 'command', command: 'true' }),
  buildTaskHooks: (id: string) => ({
    hooks: {},
    statusLine: { type: 'command', command: `status ${id}` },
  }),
}));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
  findLatestSessionId: () => null,
  isClaudeVersionAtLeast: () => true,
  requireSupportedClaude: async () => {},
}));
vi.mock('@main/services/claude/claudeEnv', () => ({
  buildClaudeEnv: () => ({}),
  buildSessionEnv: () => ({}),
  getDefaultEffort: () => null,
  setClaudeEnvVars: () => {},
  setSyncShellEnv: () => {},
  setDefaultEffort: () => {},
}));
const settingsWrites = vi.hoisted(() => [] as unknown[]);
vi.mock('../taskSettings', () => ({
  TASK_SETTINGS_GENERATION: 1,
  writeTaskSettings: (_id: string, settings: unknown) => {
    settingsWrites.push(settings);
    return '/u/task-settings/t1.json';
  },
}));
vi.mock('@main/services/claude/claudePaths', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isWorkspaceTrusted: async () => true,
}));
vi.mock('node-pty', () => ({ spawn: vi.fn() }));
const syncTaskSkills = vi.hoisted(() => vi.fn((..._args: unknown[]) => {}));
vi.mock('../taskSkills', () => ({ syncTaskSkills }));
vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0-test', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));

const access = {
  env: { DASH_CALLER: 'task:t1', DASH_TOKEN: 'tok' },
  allow: ['Bash(dashctl tasks get:*)'],
  sessionStart: [{ type: 'command' as const, command: 'export PATH' }],
  dashctl: '/u/control/bin/dashctl',
};

function seed(): void {
  tasks.set('t1', {
    id: 't1',
    projectId: 'p1',
    name: 'Fix login',
    path: '/wt/fix-login',
    permissionMode: 'acceptEdits',
    jobId: null,
    sessionId: null,
    extraArgs: null,
    addDirs: [],
    effort: null,
    env: {},
    dashAccess: true,
    denyInsteadOfPrompting: false,
  } as unknown as Task);
}

/** A lifecycle main.ts has not connected yet. */
const load = () => new TaskSessionService(new PtyRegistry());
const noListChanges = () => {};

beforeEach(() => {
  tasks.clear();
  settingsWrites.length = 0;
  vi.clearAllMocks();
  seed();
});

describe('session access port', () => {
  it("start asks the port for the session's access", async () => {
    const service = load();
    const sessionAccess = vi.fn(() => access);
    service.connect({ sessionAccess, taskListChanged: noListChanges });
    await service.start('t1');
    expect(sessionAccess).toHaveBeenCalledWith({ id: 't1', dashAccess: true });
    expect(settingsWrites[0]).toMatchObject({
      env: expect.objectContaining({ DASH_CALLER: 'task:t1', DASH_TOKEN: 'tok' }),
      permissions: { allow: access.allow },
    });
  });

  it("start syncs the task's skills with its Dash access", async () => {
    const service = load();
    service.connect({ sessionAccess: () => access, taskListChanged: noListChanges });
    await service.start('t1');
    expect(syncTaskSkills).toHaveBeenCalledWith('/wt/fix-login', {
      dashAccess: true,
      dashctl: '/u/control/bin/dashctl',
      dashVersion: '0.0.0-test',
    });
  });

  it('start without a port starts with no Dash access', async () => {
    const service = load();
    expect(await service.start('t1')).toEqual({ jobId: 'job-new' });
    expect(settingsWrites[0]).not.toHaveProperty('permissions');
    expect(settingsWrites[0]).not.toMatchObject({ env: { DASH_TOKEN: expect.anything() } });
  });

  it('start without a port still syncs the skills, with Dash access off', async () => {
    // The feedback skill is always written, and a stale dash skill removed.
    const service = load();
    await service.start('t1');
    expect(syncTaskSkills).toHaveBeenCalledWith('/wt/fix-login', {
      dashAccess: false,
      dashctl: null,
      dashVersion: '0.0.0-test',
    });
  });
});
