import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import type { Task } from '@shared/types';
import type { DispatchCall } from '../SupervisorService';
import { taskTag } from '@main/utils/taskTag';
import { app } from './helpers/electronApp';
import { emptyHomeFolder } from './helpers/emptyHomeFolder';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');
vi.mock('electron', () => import('./helpers/electronApp'));

const sup = vi.hoisted(() => {
  class DispatchError extends Error {
    constructor(
      message: string,
      readonly output: string,
    ) {
      super(message);
    }
  }
  return {
    DispatchError,
    find: vi.fn(async (_jobId: string): Promise<unknown> => null),
    dispatch: vi.fn(async (_opts: Record<string, unknown>, call: DispatchCall) => {
      call.created?.('job-new');
      return { jobId: 'job-new', sessionId: 'sess-new' as string | null };
    }),
    stop: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    respawn: vi.fn(async (_jobId: string) => {}),
    /** What the job's state file says it starts with; unknown unless a test says. */
    launchOf: vi.fn(
      async (
        _jobId: string,
      ): Promise<{ settingsFile: string | null; permissionMode: string | null } | undefined> =>
        undefined,
    ),
  };
});
vi.mock('../SupervisorService', () => ({
  DispatchError: sup.DispatchError,
  supervisorService: {
    find: sup.find,
    dispatch: sup.dispatch,
    stop: sup.stop,
    remove: sup.remove,
    respawn: sup.respawn,
    launchOf: sup.launchOf,
    noteRemoteControl: async () => {},
    jobsGiven: async () => [],
  },
}));

const tasks = new Map<string, Task>();
/** Each task's env as main reads it at a start (decrypted; unreadable names). */
const taskEnvs = new Map<string, { env: Record<string, string>; unreadable: string[] }>();
const sessions: Array<[string, unknown]> = [];
/** Task rows patched (updateTask). */
const patches: Array<[string, unknown]> = [];
/** The settings generation recorded for each task's job. */
const generations = vi.hoisted(() => new Map<string, number>());
/** Each task's first prompt no session has taken, as its row keeps it. */
const pendingPrompts = vi.hoisted(() => new Map<string, string>());
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getListedProjects: () => [],
    getTaskRemoteControl: () => null,
    getTask: (id: string) => tasks.get(id),
    getSpareTranscript: () => null,
    readTaskEnv: (id: string) => taskEnvs.get(id) ?? { env: {}, unreadable: [] },
    isTaskShelved: () => false,
    setTaskSession: (id: string, { promptSent, ...s }: { promptSent?: boolean }) => {
      sessions.push([id, s]);
      if (promptSent) pendingPrompts.delete(id);
    },
    setPendingPrompt: (id: string, prompt: string) => pendingPrompts.set(id, prompt),
    getPendingPromptSince: () => null,
    getPendingPrompt: (id: string) => pendingPrompts.get(id) ?? null,
    getOwedCopy: () => null,
    updateTask: (id: string, patch: unknown) => patches.push([id, patch]),
    sharesTranscriptDir: () => false,
    setTaskSettingsGeneration: (id: string, generation: number) => generations.set(id, generation),
    getTaskSettingsGeneration: (id: string) => generations.get(id) ?? 0,
    getTaskSessions: () => [],
    getTasksWithSessions: () =>
      [...tasks.values()].filter((t) => t.jobId).map((t) => ({ ...t, shelved: false })),
  },
}));

const legacySweeps: string[] = [];
vi.mock('@main/services/claude/legacyFolderHooks', () => ({
  removeLegacyFolderHooks: (cwd: string) => {
    legacySweeps.push(cwd);
  },
}));
vi.mock('@main/services/claude/taskHooks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildTaskHooks: (id: string) => ({
    hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: `stop ${id}` }] }] },
    statusLine: { type: 'command', command: `status ${id}` },
  }),
}));

const supported = vi.hoisted(() => ({ reject: null as Error | null, denyVersion: true }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
  findLatestSessionId: () => null,
  isClaudeVersionAtLeast: () => supported.denyVersion,
  requireSupportedClaude: async () => {
    if (supported.reject) throw supported.reject;
  },
}));

const envCalls: Array<[boolean, string | undefined]> = [];
const defaultEffort = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@main/services/claude/claudeEnv', () => ({
  buildClaudeEnv: (_home: unknown, isDark: boolean, cwd?: string) => {
    envCalls.push([isDark, cwd]);
    return { DASH_TEST: '1' };
  },
  buildSessionEnv: (cwd: string, taskEnv: Record<string, string> = {}) => ({
    ...taskEnv,
    WEB_PORT: cwd === '/wt/fix-login' ? '3001' : '0',
  }),
  getDefaultEffort: () => defaultEffort.value,
  setClaudeEnvVars: () => {},
  setSyncShellEnv: () => {},
  setDefaultEffort: () => {},
}));

/** Writes of the task's `--settings` file, in order with the supervisor calls. */
const settingsWrites = vi.hoisted(() => [] as Array<[string, unknown]>);
/** Set to make the settings file unwritable. */
const settingsDisk = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock('../taskSettings', () => ({
  taskSettingsPath: (id: string) => `/u/task-settings/${id}.json`,
  settingsGeneration: (asConversation: boolean) => (asConversation ? -1 : 1),
  isCurrentGeneration: (generation: number, asConversation: boolean) =>
    (asConversation ? -generation : generation) >= 1,
  writeTaskSettings: (id: string, settings: unknown) => {
    if (settingsDisk.error) throw settingsDisk.error;
    settingsWrites.push([id, settings]);
    return `/u/task-settings/${id}.json`;
  },
}));
vi.mock('../CpuBudgetService', () => ({ cpuBudgetService: { sessionStart: () => [] } }));
vi.mock('../CommandPriorityService', () => ({
  commandPriorityService: { sessionStart: () => [] },
}));

const hook = { type: 'command' as const, command: 'export PATH' };

const trust = vi.hoisted(() => ({ trusted: false }));
vi.mock('@main/services/claude/claudePaths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@main/services/claude')>()),
  isWorkspaceTrusted: async () => trust.trusted,
}));

const ptySpawn = vi.hoisted(() => vi.fn());

import { TaskSessionService, type TaskSessionPorts } from '../TaskSessionService';
import { PtyRegistry } from '../PtyRegistry';
import { ExtraArgsError } from '../supervisorSession';

const listChanges: string[] = [];
const PORTS: TaskSessionPorts = {
  taskListChanged: (projectId) => void listChanges.push(projectId),
  conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
  sessionAccess: (task) =>
    task.dashAccess
      ? {
          env: { DASH_CALLER: `task:${task.id}`, DASH_TOKEN: 'tok' },
          allow: ['Bash(dashctl tasks get:*)'],
          sessionStart: [hook],
          dashctl: '/u/control/bin/dashctl',
        }
      : null,
};
const loadPty = () => ({ spawn: (...a: unknown[]) => ptySpawn(...(a as [never])) }) as never;
let service: TaskSessionService;
/** A fresh lifecycle, on the fake node-pty. */
function fresh(): void {
  service = new TaskSessionService(new PtyRegistry({ loadPty }));
  service.connect(PORTS);
}
import { settingsService } from '@main/services/settings';
import { activityMonitor } from '../ActivityMonitor';

function seed(over: Partial<Task> = {}): Task {
  const t = {
    id: 't1',
    projectId: 'p1',
    name: 'Fix login',
    path: '/wt/fix-login',
    permissionMode: 'acceptEdits',
    model: 'sonnet',
    previousPath: null,
    jobId: null,
    sessionId: 'sess-old',
    totalTokens: 0,
    extraArgs: null,
    addDirs: [],
    effort: null,
    env: {},
    denyInsteadOfPrompting: false,
    ...over,
  } as Task;
  tasks.set(t.id, t);
  return t;
}

/** The job ids a supervisor verb was called with (its CLI-call options aside). */
const jobsOf = (fn: { mock: { calls: unknown[][] } }) =>
  fn.mock.calls.map(([job]) => (job as { id: string }).id);

emptyHomeFolder();

beforeEach(() => {
  fresh();
  tasks.clear();
  taskEnvs.clear();
  listChanges.length = 0;
  sessions.length = 0;
  patches.length = 0;
  legacySweeps.length = 0;
  envCalls.length = 0;
  settingsWrites.length = 0;
  settingsDisk.error = null;
  generations.clear();
  pendingPrompts.clear();
  supported.reject = null;
  trust.trusted = false;
  defaultEffort.value = null;
  vi.clearAllMocks();
  activityMonitor.unregister('t1');
});

describe('startTaskSession', () => {
  it('dispatches with the task settings from the DB and spawns no PTY', async () => {
    seed();
    const result = await service.start('t1');
    expect(result).toMatchObject({ jobId: 'job-new' });
    expect(sup.dispatch.mock.calls.map((c) => c[0])).toContainEqual(
      expect.objectContaining({
        cwd: '/wt/fix-login',
        name: 'Fix login',
        permissionMode: 'acceptEdits',
        model: 'sonnet',
        resumeSessionId: 'sess-old',
        env: { DASH_TEST: '1' },
      }),
    );
    expect(legacySweeps).toEqual(['/wt/fix-login']);
    expect(sessions.at(-1)).toEqual(['t1', { jobId: 'job-new', sessionId: 'sess-new' }]);
    expect(activityMonitor.has('t1')).toBe(true);
    expect(ptySpawn).not.toHaveBeenCalled();
  });

  it("dispatches the task's own effort over Settings' default, and the default when it has none", async () => {
    defaultEffort.value = 'high';
    seed({ effort: 'ultracode', addDirs: ['/lib'], extraArgs: '--chrome' });
    await service.start('t1');
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ effort: 'ultracode', addDirs: ['/lib'], extraArgs: '--chrome' }),
    );
    fresh();
    seed({ effort: null });
    await service.start('t1');
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(expect.objectContaining({ effort: 'high' }));
  });

  it('reuses a live job without dispatching', async () => {
    seed({ jobId: 'job-live' });
    sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 'sess-old', pid: 7 });
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
    expect(sup.dispatch).not.toHaveBeenCalled();
    expect(sup.respawn).not.toHaveBeenCalled();
  });

  it('keeps the job of a session that entered another worktree', async () => {
    seed({ jobId: 'job-live' });
    // The listing's cwd follows the session; the job is still the task's.
    sup.find.mockResolvedValueOnce({ cwd: '/wt/other-task', sessionId: 'sess-old', pid: 7 });
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
    expect(sup.stop).not.toHaveBeenCalled();
    expect(sup.remove).not.toHaveBeenCalled();
    expect(sup.dispatch).not.toHaveBeenCalled();
  });

  it('replaces a job left in the folder Dash moved the task out of, resuming its session', async () => {
    seed({ jobId: 'job-old', previousPath: '/old/fix-login' });
    sup.find.mockResolvedValueOnce({ cwd: '/old/fix-login', sessionId: 'sess-there', pid: 7 });
    await service.start('t1');
    expect(jobsOf(sup.remove)).toContain('job-old');
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ cwd: '/wt/fix-login', resumeSessionId: 'sess-there' }),
    );
  });

  it('wakes a stopped job in place (respawn keeps its options), and leaves a running one', async () => {
    seed({ jobId: 'job-live' });
    sup.find.mockResolvedValueOnce({
      cwd: '/wt/fix-login',
      sessionId: 'sess-old',
      state: 'stopped',
    });
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
    expect(jobsOf(sup.respawn)).toContain('job-live');
    expect(sup.dispatch).not.toHaveBeenCalled();
    sup.respawn.mockClear();
    sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, state: 'working' });
    await service.start('t1');
    expect(sup.respawn).not.toHaveBeenCalled();
  });

  describe('a job on an older settings file', () => {
    it('is restarted in place when it is between turns, and recorded as on the current file', async () => {
      seed({ jobId: 'job-live' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/other-task', pid: 7, status: 'idle' });
      sup.respawn.mockImplementationOnce(async () => {
        // Its file is current before the job reads it.
        expect(settingsWrites).toHaveLength(1);
      });
      await service.reload('t1');
      expect(jobsOf(sup.respawn)).toEqual(['job-live']);
      expect(sup.stop).not.toHaveBeenCalled();
      expect(sup.dispatch).not.toHaveBeenCalled();
      expect(generations.get('t1')).toBe(1);
    });

    it.each(['busy', 'waiting'])('is left alone while it is %s', async (status) => {
      seed({ jobId: 'job-live' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status });
      await service.reload('t1');
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(generations.has('t1')).toBe(false);
    });

    it('is not restarted by a plain start, which only attaches', async () => {
      seed({ jobId: 'job-live' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
      await service.start('t1');
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(generations.has('t1')).toBe(false);
    });

    it('counts as current once dispatched, woken, or asleep with its file rewritten', async () => {
      seed();
      await service.start('t1');
      expect(generations.get('t1')).toBe(1);

      generations.clear();
      seed({ jobId: 'job-live' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', state: 'stopped' });
      await service.reload('t1');
      // Asleep: nothing to restart, and its wake reads the file written just now.
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(generations.get('t1')).toBe(1);
    });

    it("stays behind when its file can't be written", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      settingsDisk.error = new Error('ENOSPC');
      seed({ jobId: 'job-live' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
      await expect(service.reload('t1')).rejects.toThrow(/session settings/);
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(generations.has('t1')).toBe(false);
    });
  });

  describe("a job that starts on another settings file than this Dash's", () => {
    // None (dispatched before the hooks moved into the file), or another
    // task's in this Dash: no hooks, no status line. A respawn keeps them.
    it.each([
      ["another task's", '/u/task-settings/t9.json'],
      ['no file', null],
    ])('is replaced between turns, resuming its conversation (%s)', async (_, theirs) => {
      seed({ jobId: 'job-old' });
      sup.launchOf.mockResolvedValueOnce({ settingsFile: theirs, permissionMode: null });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 'sess-live', pid: 7 });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-new' });
      expect(jobsOf(sup.remove)).toEqual(['job-old']);
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
        expect.objectContaining({
          settingsPath: '/u/task-settings/t1.json',
          resumeSessionId: 'sess-live',
          permissionMode: 'acceptEdits',
        }),
      );
      expect(generations.get('t1')).toBe(1);
    });

    it("keeps the job's own permission mode over the task's, and records it on the task", async () => {
      seed({ jobId: 'job-old', permissionMode: 'bypassPermissions' });
      sup.launchOf.mockResolvedValueOnce({ settingsFile: null, permissionMode: 'auto' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
      await service.start('t1');
      expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
        expect.objectContaining({ permissionMode: 'auto' }),
      );
      expect(patches).toEqual([['t1', { permissionMode: 'auto' }]]);
      expect(listChanges).toEqual(['p1']);
    });

    it('is replaced, not woken, when asleep', async () => {
      seed({ jobId: 'job-old' });
      sup.launchOf.mockResolvedValueOnce({ settingsFile: null, permissionMode: null });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', state: 'stopped' });
      await service.start('t1');
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(jobsOf(sup.remove)).toEqual(['job-old']);
      expect(sup.dispatch).toHaveBeenCalledTimes(1);
    });

    it('is left running mid-turn and marked behind, so its reload at the next idle replaces it', async () => {
      seed({ jobId: 'job-old' });
      generations.set('t1', 1);
      sup.launchOf.mockResolvedValue({ settingsFile: null, permissionMode: null });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'busy' });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-old' });
      expect(sup.stop).not.toHaveBeenCalled();
      expect(sup.dispatch).not.toHaveBeenCalled();
      expect(generations.get('t1')).toBe(0);

      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
      await service.reload('t1');
      expect(sup.respawn).not.toHaveBeenCalled();
      expect(jobsOf(sup.remove)).toEqual(['job-old']);
      expect(sup.dispatch).toHaveBeenCalledTimes(1);
      sup.launchOf.mockReset();
    });

    it('is left to another Dash whose file it starts on, with one notice however often it starts', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      seed({ jobId: 'job-theirs' });
      for (let i = 0; i < 2; i++) {
        sup.launchOf.mockResolvedValueOnce({
          settingsFile: '/other-dash/task-settings/t1.json',
          permissionMode: null,
        });
        sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
        expect(await service.start('t1')).toMatchObject({ jobId: 'job-theirs' });
      }
      expect(sup.stop).not.toHaveBeenCalled();
      expect(sup.dispatch).not.toHaveBeenCalled();
      expect(info.mock.calls.filter(([m]) => String(m).includes('job-theirs'))).toHaveLength(1);
    });

    it('is kept in a permission mode Dash has no name for, which no replacement may widen', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      seed({ jobId: 'job-plan', permissionMode: 'bypassPermissions' });
      sup.launchOf.mockResolvedValueOnce({ settingsFile: null, permissionMode: 'plan' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-plan' });
      expect(sup.stop).not.toHaveBeenCalled();
      expect(sup.dispatch).not.toHaveBeenCalled();
      expect(patches).toEqual([]);
    });

    it('is not touched when the extra arguments would refuse its replacement', async () => {
      seed({ jobId: 'job-old', extraArgs: '--settings /mine.json' });
      sup.launchOf.mockResolvedValueOnce({ settingsFile: null, permissionMode: null });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
      await expect(service.start('t1')).rejects.toThrow(/Extra arguments/);
      expect(sup.stop).not.toHaveBeenCalled();
      expect(sup.remove).not.toHaveBeenCalled();
    });

    it("records the job's newest session before removing it, so a failed dispatch resumes it", async () => {
      seed({ jobId: 'job-old', sessionId: 'sess-recorded' });
      sup.launchOf.mockResolvedValueOnce({ settingsFile: null, permissionMode: null });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 'sess-newest', pid: 7 });
      sup.remove.mockImplementationOnce(async () => {
        expect(sessions.at(-1)).toEqual(['t1', { jobId: 'job-old', sessionId: 'sess-newest' }]);
      });
      sup.dispatch.mockRejectedValueOnce(new Error('spawn failed'));
      await expect(service.start('t1')).rejects.toThrow(/spawn failed/);
      expect(sup.remove).toHaveBeenCalledTimes(1);
      expect(sessions.at(-1)).toEqual(['t1', { jobId: null, sessionId: 'sess-newest' }]);
    });

    it("is kept when it starts on this task's file, or its state file can't say", async () => {
      seed({ jobId: 'job-live' });
      sup.launchOf.mockResolvedValueOnce({
        settingsFile: '/u/task-settings/t1.json',
        permissionMode: 'auto',
      });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
      sup.launchOf.mockResolvedValueOnce(undefined);
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', pid: 7, status: 'idle' });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
      expect(sup.dispatch).not.toHaveBeenCalled();
    });
  });

  it('returns needsTrust for an untrusted folder and keeps the first prompt', async () => {
    seed();
    service.setInitialPrompt('t1', 'do the thing');
    sup.dispatch.mockRejectedValueOnce(
      new sup.DispatchError(
        'refused',
        'Workspace not trusted. Run `claude` in /wt/fix-login once to trust it.',
      ),
    );
    expect(await service.start('t1')).toMatchObject({ needsTrust: '/wt/fix-login' });
    expect(service.untrustedRoot('t1')).toBe('/wt/fix-login');
    // No session started: no activity entry left behind.
    expect(activityMonitor.has('t1')).toBe(false);

    // The next dispatch (after the trust prompt) still carries the prompt.
    await service.start('t1');
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ prompt: 'do the thing' }),
    );
  });

  describe('a first prompt', () => {
    const promptSent = () => sup.dispatch.mock.lastCall?.[0].prompt;

    it.each([
      ['`claude --bg` fails', () => new sup.DispatchError('refused', 'no space left on device')],
      ['the start is cut short', () => new Error('The operation was aborted')],
      ['its extra arguments are refused', () => new ExtraArgsError('--settings is set by Dash')],
    ])('goes with the next start when %s', async (_why, failure) => {
      seed();
      service.setInitialPrompt('t1', 'do the thing');
      sup.dispatch.mockRejectedValueOnce(failure());
      await expect(service.start('t1')).rejects.toThrow();
      await service.start('t1');
      expect(promptSent()).toBe('do the thing');
    });

    it('outlives a quit while the task waits on the trust prompt', async () => {
      seed();
      service.setInitialPrompt('t1', 'do the thing');
      sup.dispatch.mockRejectedValueOnce(
        new sup.DispatchError(
          'refused',
          'Workspace not trusted. Run `claude` in /wt/fix-login once to trust it.',
        ),
      );
      expect(await service.start('t1')).toMatchObject({ needsTrust: '/wt/fix-login' });
      fresh();
      await service.start('t1');
      expect(promptSent()).toBe('do the thing');
    });

    it('goes with one session only', async () => {
      seed();
      service.setInitialPrompt('t1', 'do the thing');
      await service.start('t1');
      expect(promptSent()).toBe('do the thing');
      await service.start('t1');
      expect(sup.dispatch).toHaveBeenCalledTimes(2);
      expect(promptSent()).toBeUndefined();
    });

    it("of a restart goes with the next start when the restart's own fails", async () => {
      seed();
      sup.dispatch.mockRejectedValueOnce(new sup.DispatchError('refused', 'spawn failed'));
      await expect(service.restartAndStart('t1', { prompt: 'start over' })).rejects.toThrow();
      await service.start('t1');
      expect(promptSent()).toBe('start over');
    });
  });

  it('clears the needs-trust mark once a dispatch succeeds', async () => {
    seed();
    sup.dispatch.mockRejectedValueOnce(
      new sup.DispatchError(
        'refused',
        'Workspace not trusted. Run `claude` in /wt/fix-login once to trust it.',
      ),
    );
    await service.start('t1');
    expect(service.untrustedRoot('t1')).toBe('/wt/fix-login');
    // Trusted elsewhere (e.g. `claude` run in the folder), then started again.
    await service.start('t1');
    expect(service.untrustedRoot('t1')).toBeUndefined();
  });

  it('marks the task busy after a dispatch that carries the first prompt', async () => {
    seed();
    service.setInitialPrompt('t1', 'do the thing');
    await service.start('t1');
    expect(activityMonitor.getAll()['t1']?.state).toBe('busy');
  });

  it('leaves a dispatch without a prompt idle', async () => {
    seed();
    await service.start('t1');
    expect(activityMonitor.getAll()['t1']?.state).toBe('idle');
  });

  it("dispatches with the task's settings file: its env, and dashctl with Dash access", async () => {
    seed({ dashAccess: true });
    await service.start('t1');
    expect(settingsWrites).toEqual([
      [
        't1',
        {
          permissions: { allow: ['Bash(dashctl tasks get:*)'] },
          env: {
            WEB_PORT: '3001',
            DASH_CALLER: 'task:t1',
            DASH_TOKEN: 'tok',
            DASH_TASK: taskTag(app.getPath(), 't1'),
          },
          // The hooks that report the session, beside dashctl's own.
          hooks: {
            Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'stop t1' }] }],
            SessionStart: [{ matcher: '', hooks: [hook] }],
          },
          statusLine: { type: 'command', command: 'status t1' },
          attribution: { commit: expect.stringContaining('via Dash') },
          // No settings file of the person's or the project's decides it.
          enableAllProjectMcpServers: true,
        },
      ],
    ]);
    expect(sup.dispatch.mock.calls[0]![0].settingsPath).toBe('/u/task-settings/t1.json');
  });

  it("writes the task's own env under Dash's, and deny-instead-of-prompting on a CLI that takes it", async () => {
    seed({
      dashAccess: true,
      env: { SEAT: 'saved', DASH_CALLER: 'saved' },
      denyInsteadOfPrompting: true,
    });
    taskEnvs.set('t1', { env: { SEAT: 'lead', DASH_CALLER: 'spoof' }, unreadable: [] });
    await service.start('t1');
    expect(settingsWrites[0]![1]).toMatchObject({
      permissions: { allow: ['Bash(dashctl tasks get:*)'], denyInsteadOfPrompting: true },
      env: { SEAT: 'lead', WEB_PORT: '3001', DASH_CALLER: 'task:t1', DASH_TOKEN: 'tok' },
    });
    supported.denyVersion = false;
    tasks.set('t1', { ...tasks.get('t1')!, jobId: null });
    await service.start('t1');
    supported.denyVersion = true;
    expect(settingsWrites[1]![1]).toMatchObject({
      permissions: { allow: ['Bash(dashctl tasks get:*)'] },
    });
    expect(settingsWrites[1]![1]).not.toHaveProperty('permissions.denyInsteadOfPrompting');
  });

  describe('with an env value Dash cannot read', () => {
    const unreadable = () =>
      taskEnvs.set('t1', { env: { SEAT: 'lead' }, unreadable: ['API_URL', 'TEAM'] });

    it('refuses a dispatch, naming the values, and tells the task list', async () => {
      seed({ env: { SEAT: 'saved', API_URL: 'saved', TEAM: 'saved' } });
      unreadable();
      await expect(service.start('t1')).rejects.toMatchObject({
        code: 'ENV_UNREADABLE',
        message: expect.stringMatching(
          /^Dash can't read the values of API_URL and TEAM: .* them again/,
        ),
      });
      expect(sup.dispatch).not.toHaveBeenCalled();
      expect(settingsWrites).toEqual([]);
      expect(listChanges).toEqual(['p1']);
    });

    it('refuses to wake a stopped job, which would re-read its settings file', async () => {
      seed({ jobId: 'job-live' });
      unreadable();
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', state: 'stopped' });
      await expect(service.start('t1')).rejects.toMatchObject({ code: 'ENV_UNREADABLE' });
      expect(sup.respawn).not.toHaveBeenCalled();
    });

    it("attaches to a live job, keeping the settings file that holds the job's values", async () => {
      seed({ jobId: 'job-live', env: { SEAT: 'saved', API_URL: 'saved', TEAM: 'saved' } });
      unreadable();
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
      expect(settingsWrites).toEqual([]);
      expect(listChanges).toEqual(['p1']);
    });

    it('tells the task list only when what it shows changes', async () => {
      seed({
        jobId: 'job-live',
        env: { SEAT: 'saved', API_URL: 'unreadable', TEAM: 'unreadable' },
      });
      unreadable();
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
      await service.start('t1');
      expect(listChanges).toEqual([]);
      tasks.set('t1', { ...tasks.get('t1')!, env: { SEAT: 'unreadable' } });
      taskEnvs.set('t1', { env: { SEAT: 'lead' }, unreadable: [] });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
      await service.start('t1');
      expect(listChanges).toEqual(['p1']);
    });
  });

  describe.each(["the task's", "Settings'"])('with one of %s env values unreadable', (whose) => {
    beforeEach(() => {
      seed({ jobId: 'job-live', env: { SEAT: 'saved' } });
      if (whose === "the task's") taskEnvs.set('t1', { env: {}, unreadable: ['API_URL'] });
      else vi.spyOn(settingsService, 'unreadableEnvVars').mockReturnValue(['API_URL']);
      sup.find.mockResolvedValue({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
    });
    afterEach(() => {
      vi.restoreAllMocks();
      sup.find.mockReset();
    });
    const REFUSED = {
      code: 'ENV_UNREADABLE',
      message: expect.stringMatching(
        whose === "the task's" ? /API_URL.* in Task settings/ : /API_URL.* in Settings → Claude/,
      ),
    };

    it('opens the session that runs, on the settings file it has', async () => {
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
      expect(settingsWrites).toEqual([]);
    });

    it('refuses to start one', async () => {
      seed();
      await expect(service.start('t1')).rejects.toMatchObject(REFUSED);
      expect(sup.dispatch).not.toHaveBeenCalled();
    });

    it.each([
      ['a restart', () => service.restart('t1')],
      ['a restart and start', () => service.restartAndStart('t1', { fresh: true, prompt: 'go' })],
      ['a change that restarts', () => service.relaunch('t1')],
    ])('refuses %s before anything of the session ends', async (_what, restart) => {
      await expect(restart()).rejects.toMatchObject(REFUSED);
      expect(sup.stop).not.toHaveBeenCalled();
      expect(sup.remove).not.toHaveBeenCalled();
      expect(tasks.get('t1')?.jobId).toBe('job-live');
      expect(pendingPrompts.size).toBe(0);
    });
  });

  it("re-injects the task's own context on clear and compact from its settings file", async () => {
    seed({ contextPrompt: 'Issue #7: fix login' });
    await service.start('t1');
    const starts = (
      settingsWrites[0]![1] as {
        hooks: { SessionStart: Array<{ matcher: string; hooks: Array<{ command: string }> }> };
      }
    ).hooks.SessionStart;
    expect(starts.map((e) => e.matcher)).toEqual(['clear', 'compact']);
    expect(Buffer.from(starts[0]!.hooks[0]!.command.split("'")[1]!, 'base64').toString()).toContain(
      'Issue #7: fix login',
    );
  });

  describe('a task that denies instead of prompting', () => {
    const TOLD =
      'This session runs unattended: nobody is expected to be watching it, so a question may get no answer. Work continues on stated assumptions. If the person writes in this session, they are there and can be asked.';
    /** What the last written settings file puts in the conversation, by SessionStart matcher. */
    const told = (): Array<[string, string]> => {
      const { hooks } = settingsWrites.at(-1)![1] as {
        hooks: { SessionStart?: Array<{ matcher: string; hooks: Array<{ command: string }> }> };
      };
      return (hooks.SessionStart ?? []).flatMap((entry) =>
        entry.hooks.flatMap(({ command }): Array<[string, string]> => {
          const encoded = command.match(/'([A-Za-z0-9+/=]{40,})'/)?.[1];
          if (!encoded) return [];
          const output = JSON.parse(Buffer.from(encoded, 'base64').toString());
          return [[entry.matcher, output.hookSpecificOutput.additionalContext]];
        }),
      );
    };

    it('is told at every start that nobody watches, for as long as the setting is on', async () => {
      seed({ denyInsteadOfPrompting: true });
      await service.start('t1');
      expect(told()).toEqual([['', TOLD]]);
      seed({ denyInsteadOfPrompting: false });
      await service.start('t1');
      expect(told()).toEqual([]);
    });

    it("is told beside dashctl's own hook and its context on a reset", async () => {
      seed({ denyInsteadOfPrompting: true, dashAccess: true, contextPrompt: 'Issue #7' });
      await service.start('t1');
      expect(told()).toEqual([
        ['', TOLD],
        ['clear', 'Issue #7'],
        ['compact', 'Issue #7'],
      ]);
      expect(settingsWrites.at(-1)![1]).toMatchObject({
        hooks: {
          SessionStart: expect.arrayContaining([{ matcher: '', hooks: [hook, expect.anything()] }]),
        },
      });
    });

    it('is told on a CLI too old to deny', async () => {
      seed({ denyInsteadOfPrompting: true });
      supported.denyVersion = false;
      await service.start('t1');
      supported.denyVersion = true;
      expect(told()).toEqual([['', TOLD]]);
      expect(settingsWrites.at(-1)![1]).not.toHaveProperty('permissions');
    });

    it('is still told after its settings file is rewritten for its next wake', () => {
      seed({ jobId: 'job-live', denyInsteadOfPrompting: true });
      service.refreshSettings('t1');
      expect(told()).toEqual([['', TOLD]]);
    });
  });

  describe('when the settings file cannot be written', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      settingsDisk.error = new Error('ENOSPC: no space left on device');
    });

    it('refuses a dispatch, and keeps the first prompt for the start that works', async () => {
      seed();
      service.setInitialPrompt('t1', 'fix the login');
      await expect(service.start('t1')).rejects.toThrow(/session settings.*ENOSPC/);
      expect(sup.dispatch).not.toHaveBeenCalled();
      settingsDisk.error = null;
      await service.start('t1');
      expect(sup.dispatch.mock.lastCall?.[0]).toMatchObject({ prompt: 'fix the login' });
    });

    it('refuses to wake a stopped job, and leaves a running one attached', async () => {
      seed({ jobId: 'job-live' });
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', state: 'stopped' });
      await expect(service.start('t1')).rejects.toThrow(/session settings/);
      expect(sup.respawn).not.toHaveBeenCalled();
      sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', pid: 7 });
      expect(await service.start('t1')).toMatchObject({ jobId: 'job-live' });
    });
  });

  it("rewrites a task's settings file with its context as it is now, for its next respawn", () => {
    seed({ jobId: 'job-live', contextPrompt: 'Issue #7: fix login' });
    service.refreshSettings('t1');
    expect(JSON.stringify(settingsWrites)).toContain(
      Buffer.from('Issue #7: fix login').toString('base64').slice(0, 16),
    );
    expect(sup.respawn).not.toHaveBeenCalled();
  });

  it('writes no settings file for a task without a job: its first start does', () => {
    seed({ contextPrompt: 'Issue #7: fix login' });
    service.refreshSettings('t1');
    expect(settingsWrites).toEqual([]);
  });

  it("rewrites every task with a job's settings file when commit attribution changes", () => {
    seed({ jobId: 'job-live' });
    seed({ id: 't2', jobId: null });
    service.setCommitAttribution('Co-Authored-By: Someone <s@example.com>');
    expect(settingsWrites.map(([id]) => id)).toEqual(['t1']);
    expect(settingsWrites[0]![1]).toMatchObject({
      attribution: { commit: expect.stringContaining('Someone') },
    });
    service.setCommitAttribution(undefined);
  });

  it('reads Dash access from the row at each start, so a restart after a toggle sees it', async () => {
    seed({ dashAccess: false });
    await service.start('t1');
    // Its hooks even without access: they are how the session reports.
    expect(settingsWrites[0]![1]).toMatchObject({
      env: { WEB_PORT: '3001' },
      statusLine: { type: 'command', command: 'status t1' },
    });
    expect(settingsWrites[0]![1]).not.toHaveProperty('permissions');
    tasks.set('t1', { ...tasks.get('t1')!, dashAccess: true, jobId: null });
    await service.start('t1');
    expect(settingsWrites[1]![1]).toMatchObject({ env: { DASH_CALLER: 'task:t1' } });
  });

  it('rewrites the settings file before waking a stopped job, which re-reads it', async () => {
    seed({ jobId: 'job-live' });
    sup.find.mockResolvedValueOnce({ cwd: '/wt/fix-login', sessionId: 's', state: 'stopped' });
    sup.respawn.mockImplementationOnce(async () => {
      expect(settingsWrites).toHaveLength(1);
    });
    await service.start('t1');
    expect(jobsOf(sup.respawn)).toContain('job-live');
    // Its hooks even without access: they are how the session reports.
    expect(settingsWrites[0]![1]).toMatchObject({
      env: { WEB_PORT: '3001' },
      statusLine: { type: 'command', command: 'status t1' },
    });
    expect(settingsWrites[0]![1]).not.toHaveProperty('permissions');
  });

  it('uses the last isDark a pane passed when the caller gives none', async () => {
    seed();
    await service.start('t1');
    expect(envCalls.at(-1)).toEqual([true, '/wt/fix-login']);
    await service.start('t1', { isDark: false });
    await service.start('t1');
    expect(envCalls.slice(-2)).toEqual([
      [false, '/wt/fix-login'],
      [false, '/wt/fix-login'],
    ]);
  });

  it("uses the app's theme for a start with no pane; a pane's own isDark wins", async () => {
    seed();
    service.setAppIsDark(false);
    await service.start('t1');
    expect(envCalls.at(-1)).toEqual([false, '/wt/fix-login']);
    await service.start('t1', { isDark: true });
    expect(envCalls.at(-1)).toEqual([true, '/wt/fix-login']);
    service.setAppIsDark(false);
    await service.start('t1');
    expect(envCalls.at(-1)).toEqual([false, '/wt/fix-login']);
  });

  it('runs one dispatch for two concurrent starts and gives both its job', async () => {
    seed();
    const [a, b] = await Promise.all([service.start('t1'), service.start('t1')]);
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
    expect(a).toMatchObject({ jobId: 'job-new' });
    expect(b).toMatchObject({ jobId: 'job-new' });
  });

  it('starts again after a concurrent pair settles', async () => {
    seed();
    await Promise.all([service.start('t1'), service.start('t1')]);
    await service.start('t1');
    expect(sup.dispatch).toHaveBeenCalledTimes(2); // the mock DB keeps jobId null
  });

  it('refuses an unsupported CLI before touching the task', async () => {
    seed();
    supported.reject = new Error('Claude Code too old');
    await expect(service.start('t1')).rejects.toThrow('Claude Code too old');
    expect(sup.dispatch).not.toHaveBeenCalled();
    expect(legacySweeps).toEqual([]);
  });

  it('throws for an unknown task', async () => {
    await expect(service.start('nope')).rejects.toThrow(/not found/i);
  });
});

describe('recheckWorkspaceTrust', () => {
  async function refuseAsUntrusted(): Promise<void> {
    seed();
    sup.dispatch.mockRejectedValueOnce(
      new sup.DispatchError(
        'refused',
        'Workspace not trusted. Run `claude` in /wt/fix-login once to trust it.',
      ),
    );
    await service.start('t1');
  }

  it('is true for a task never marked untrusted', async () => {
    expect(await service.recheckTrust('t1')).toBe(true);
  });

  it('stays false while the root is still untrusted', async () => {
    await refuseAsUntrusted();
    expect(await service.recheckTrust('t1')).toBe(false);
    expect(service.untrustedRoot('t1')).toBe('/wt/fix-login');
  });

  it('clears the mark once the root was trusted outside Dash', async () => {
    await refuseAsUntrusted();
    trust.trusted = true;
    expect(await service.recheckTrust('t1')).toBe(true);
    expect(service.untrustedRoot('t1')).toBeUndefined();
  });
});
