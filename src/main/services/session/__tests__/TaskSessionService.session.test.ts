import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Task } from '@shared/types';
import type { DispatchCall } from '../SupervisorService';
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
    find: vi.fn(
      async (_jobId: string): Promise<unknown> => ({ cwd: '/wt/t1', sessionId: 's1', pid: 7 }),
    ),
    dispatch: vi.fn(async (_opts: Record<string, unknown>, call: DispatchCall) => {
      call.created?.('job-new');
      return { jobId: 'job-new', sessionId: 'sess-new' as string | null };
    }),
    stop: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    respawn: vi.fn(async () => {}),
    // Its state file can't say what it starts with: the job is kept.
    launchOf: vi.fn(async (): Promise<undefined> => undefined),
    noteRemoteControl: async () => {},
    jobsGiven: async () => [],
  };
});
vi.mock('../SupervisorService', () => ({
  DispatchError: sup.DispatchError,
  supervisorService: sup,
}));

pinPlatform('linux');

const tasks = new Map<string, Task>();
/** Tasks whose rows were marked stopped (markTaskSessionStopped). */
const stoppedRows = vi.hoisted(() => [] as string[]);
const sessions: Array<[string, unknown]> = [];
/** The settings generation recorded for each task's job. */
const generations = vi.hoisted(() => new Map<string, number>());
/** Each task's first prompt no session has taken, as its row keeps it. */
const pendingPrompts = vi.hoisted(() => new Map<string, string>());
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getListedProjects: () => [],
    getTaskRemoteControl: () => remoteControl.choice,
    getTask: (id: string) => tasks.get(id),
    getSpareTranscript: () => null,
    readTaskEnv: () => ({ env: {}, unreadable: [] }),
    setPendingPrompt: (id: string, prompt: string) => pendingPrompts.set(id, prompt),
    getPendingPromptSince: () => null,
    getPendingPrompt: (id: string) => pendingPrompts.get(id) ?? null,
    getOwedCopy: () => copied.from,
    setForkedFrom: (_id: string, from: { sessionId: string } | null) =>
      (copied.from = from?.sessionId ?? null),
    settleCopy: () => (copied.from = null),
    setTaskSession: (
      id: string,
      { promptSent, ...s }: Partial<Task> & { promptSent?: boolean },
    ) => {
      if (promptSent) pendingPrompts.delete(id);
      sessions.push([id, s]);
      Object.assign(tasks.get(id) ?? {}, s);
    },
    markTaskSessionStopped: (id: string) => stoppedRows.push(id),
    isTaskShelved: (t: Task) => Boolean(t.archivedAt),
    getTasksWithSessions: () =>
      [...tasks.values()].filter((t) => t.jobId).map((t) => ({ ...t, shelved: false })),
    sharesTranscriptDir: () => folder.shared,
    setTaskSettingsGeneration: (id: string, generation: number) => generations.set(id, generation),
    getTaskSettingsGeneration: (id: string) => generations.get(id) ?? 0,
    getTaskSessions: () => own.sessions.map((sessionId) => ({ sessionId, transcriptPath: null })),
  },
}));
/** What the row says of remote control. */
const remoteControl = vi.hoisted(() => ({ choice: null as 'on' | null }));
/** The session t1 is owed a copy of, and whether Claude Code still has its transcript. */
const copied = vi.hoisted(() => ({ from: null as string | null, isThere: true }));
/** Whether another task works in t1's folder. */
const folder = vi.hoisted(() => ({ shared: false }));
/** The sessions recorded as t1's own, the last of them the one that changed last. */
const own = vi.hoisted(() => ({ sessions: [] as string[] }));
const claude = vi.hoisted(() => ({
  removeLegacyFolderHooks: vi.fn((_cwd: string) => {}),
  requireSupportedClaude: vi.fn(async () => {}),
}));
vi.mock('@main/services/claude/legacyFolderHooks', () => ({
  removeLegacyFolderHooks: claude.removeLegacyFolderHooks,
}));
vi.mock('@main/services/claude/taskHooks', () => ({
  taskContextHook: () => ({ type: 'command', command: 'true' }),
  buildTaskHooks: (id: string) => ({
    hooks: {},
    statusLine: { type: 'command', command: `status ${id}` },
  }),
}));
vi.mock('../taskSettings', () => ({
  taskSettingsPath: (id: string) => `/u/task-settings/${id}.json`,
  settingsGeneration: (asConversation: boolean) => (asConversation ? -1 : 1),
  isCurrentGeneration: (generation: number, asConversation: boolean) =>
    (asConversation ? -generation : generation) >= 1,
  writeTaskSettings: (id: string) => `/u/task-settings/${id}.json`,
}));
// Real file work, which a flush of fake timers doesn't wait for (scratchRestart.test.ts covers it).
vi.mock('../keptScratch', () => ({
  giveScratchBack: async () => {},
  scratchSetAside: async () => {},
  setScratchAside: async () => {},
}));
vi.mock('../CpuBudgetService', () => ({ cpuBudgetService: { sessionStart: () => [] } }));
vi.mock('../CommandPriorityService', () => ({
  commandPriorityService: { sessionStart: () => [] },
}));
/** Where the mocked registry says a session's transcript is; a missing file by default. */
const transcript = vi.hoisted(() => ({ path: '/nonexistent/transcript.jsonl' }));
vi.mock('@main/services/claude/taskTranscripts', () => ({
  sessionTranscriptPath: () => transcript.path,
  conversationExists: () => (copied.isThere ? 'yes' : 'no'),
  sessionConversation: () => (fs.existsSync(transcript.path) ? 'yes' : 'no'),
  latestConversation: (sessions: { sessionId: string }[]) =>
    sessions.length === 0
      ? { exists: 'no' }
      : { exists: 'yes', home: { id: 'default' }, sessionId: sessions.at(-1)!.sessionId },
}));
const latestSession = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
  findLatestSessionId: () => latestSession.value,
  requireSupportedClaude: claude.requireSupportedClaude,
}));
const defaultEffort = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@main/services/claude/claudeEnv', () => ({
  buildClaudeEnv: () => ({ DASH_TEST: '1' }),
  buildSessionEnv: () => ({}),
  getDefaultEffort: () => defaultEffort.value,
  setClaudeEnvVars: () => {},
  setSyncShellEnv: () => {},
  setDefaultEffort: () => {},
}));

type FakeProc = {
  write: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  onData(cb: (d: string) => void): { dispose(): void };
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): { dispose(): void };
  emit(data: string): void;
  exit(): void;
};

function fakeProc(): FakeProc {
  const data = new Set<(d: string) => void>();
  const exits = new Set<(e: { exitCode: number; signal?: number }) => void>();
  const proc: FakeProc = {
    write: vi.fn(),
    kill: vi.fn(() => proc.exit()),
    resize: vi.fn(),
    onData(cb) {
      data.add(cb);
      return { dispose: () => data.delete(cb) };
    },
    onExit(cb) {
      exits.add(cb);
      return { dispose: () => exits.delete(cb) };
    },
    emit: (d) => [...data].forEach((cb) => cb(d)),
    exit: () => [...exits].forEach((cb) => cb({ exitCode: 0, signal: 1 })),
  };
  return proc;
}

const spawned: unknown[] = [];
const ptySpawn = vi.fn();

import { TaskSessionService, START_DEADLINE_MS } from '../TaskSessionService';
import { PtyRegistry } from '../PtyRegistry';

import { broadcast } from '@main/utils/broadcast';
import { activityMonitor } from '../ActivityMonitor';
import { remoteControlService } from '../RemoteControlService';
import { contextUsageService, DEFAULT_HOME } from '@main/services/claude';

const PORTS = {
  sessionAccess: () => null,
  taskListChanged: () => {},
  conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
};
const loadPty = () =>
  ({ spawn: (...a: unknown[]) => ptySpawn(...(a as [never, never, never])) }) as never;
let ptys: PtyRegistry;
let service: TaskSessionService;
/** A fresh registry and lifecycle, on the fake node-pty. */
function fresh(): void {
  ptys = new PtyRegistry({ loadPty });
  service = new TaskSessionService(ptys);
  service.connect(PORTS);
}

function procs(): FakeProc[] {
  return spawned as FakeProc[];
}

/** The job ids a supervisor verb was called with (its CLI-call options aside). */
const jobsOf = (fn: { mock: { calls: unknown[][] } }) =>
  fn.mock.calls.map(([job]) => (job as { id: string }).id);

emptyHomeFolder();

beforeEach(() => {
  vi.useFakeTimers();
  fresh();
  activityMonitor.unregister('t1');
  tasks.clear();
  sessions.length = 0;
  pendingPrompts.clear();
  for (const fn of [sup.find, sup.dispatch, sup.stop, sup.remove, sup.respawn]) fn.mockClear();
  stoppedRows.length = 0;
  claude.removeLegacyFolderHooks.mockClear();
  spawned.length = 0;
  ptySpawn.mockReset();
  ptySpawn.mockImplementation(() => {
    const p = fakeProc();
    spawned.push(p);
    return p;
  });
  tasks.set('t1', {
    id: 't1',
    name: 'T1',
    path: '/wt/t1',
    permissionMode: 'default',
    model: 'default',
    previousPath: null,
    jobId: 'job-1',
    sessionId: 's1',
    env: {},
  } as Task);
});

afterEach(() => {
  vi.useRealTimers();
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Hold the next dispatch until the test resolves it with a job id. */
function holdDispatch() {
  const d = deferred<string>();
  sup.dispatch.mockImplementationOnce(async (_opts, { signal, created }) => {
    const jobId = await d.promise;
    if (!signal?.aborted) created?.(jobId);
    return { jobId, sessionId: `sess-${jobId}` };
  });
  return d.resolve;
}

/** Let the next dispatch make `jobId` at once, and hold its session-id lookup until the test
 *  resolves it, or the start's deadline ends it. */
function holdLookup(jobId: string) {
  const d = deferred<string | null>();
  sup.dispatch.mockImplementationOnce(async (_opts, { signal, created }) => {
    created?.(jobId);
    signal?.addEventListener('abort', () => d.resolve(null));
    return { jobId, sessionId: await d.promise };
  });
  return d.resolve;
}

/** Let the awaited session lookup and spawn run. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function fakeOwner() {
  return { send: vi.fn(), isDestroyed: () => false };
}

describe('Escape or Ctrl+C typed into the agent pane', () => {
  // Claude Code's interrupt fires no hook, so the keystroke itself has to
  // bring the activity dot back from "running".
  const busy = () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setToolStart('t1', 'Bash', { command: 'sleep 100' });
  };
  const state = () => activityMonitor.getAll()['t1']!;

  it('a bare Escape returns the task to idle', async () => {
    await service.attach({ id: 't1', cols: 80, rows: 24 });
    busy();
    ptys.write('t1', '\x1b');
    expect(state().state).toBe('idle');
    expect(state().tool).toBeUndefined();
    expect(procs()[0]!.write).toHaveBeenCalledWith('\x1b');
  });

  it('Ctrl+C returns the task to idle as an interrupt', async () => {
    await service.attach({ id: 't1', cols: 80, rows: 24 });
    busy();
    ptys.write('t1', '\x03');
    expect(state().state).toBe('idle');
    expect(state().interrupted).toBe(true);
  });

  it('a CSI sequence that merely starts with Escape (arrow key) is not an interrupt', async () => {
    await service.attach({ id: 't1', cols: 80, rows: 24 });
    busy();
    ptys.write('t1', '\x1b[A');
    expect(state().state).toBe('busy');
  });

  it("Escape in a shell, or in a session that is no task's, leaves the task alone", async () => {
    await service.attachForeign({
      job: { home: DEFAULT_HOME, id: 'j9' },
      cwd: '/wt/t1',
      cols: 80,
      rows: 24,
    });
    ptys.spawn({
      id: 'shell:t1',
      kind: 'shell',
      file: '/bin/sh',
      args: [],
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      env: {},
      owner: null,
      taskId: 't1',
    });
    busy();
    ptys.write('session:j9', '\x1b');
    ptys.write('shell:t1', '\x1b');
    expect(state().state).toBe('busy');
  });
});

describe('sendRemoteControl', () => {
  it('types /rc and submits it 100 ms later', async () => {
    await service.attach({ id: 't1', cols: 80, rows: 24 });
    const pane = procs()[0]!;
    void service.enableRemoteControl('t1');
    expect(pane.write.mock.calls).toEqual([['/rc']]);
    await vi.advanceTimersByTimeAsync(100);
    expect(pane.write.mock.calls).toEqual([['/rc'], ['\r']]);
  });

  it('types nothing into a session that is starting with it on, nor twice for one link', async () => {
    remoteControl.choice = 'on';
    await service.restart('t1');
    await service.attach({ id: 't1', cols: 80, rows: 24 });
    remoteControl.choice = null;
    const pane = procs().at(-1)!;
    void service.enableRemoteControl('t1');
    await vi.advanceTimersByTimeAsync(100);
    expect(pane.write).not.toHaveBeenCalled();
  });
});

describe('remote control while the session asks something', () => {
  it.each([
    ['on', () => service.enableRemoteControl('t1')],
    ['off', () => service.disableRemoteControl('t1')],
  ])('is not turned %s: typing would answer the question', async (_, turn) => {
    const isLinked = vi.spyOn(remoteControlService, 'mayBeLinked').mockReturnValue(true);
    const isAwaited = vi.spyOn(remoteControlService, 'isAwaited').mockReturnValue(false);
    await service.attach({ id: 't1', cols: 80, rows: 24 });
    activityMonitor.register('t1', 1);
    activityMonitor.applySupervisor('t1', { state: 'waiting' }, 15_000);
    await expect(turn()).rejects.toThrow(/Answer what Claude asks/);
    await vi.advanceTimersByTimeAsync(100);
    expect(procs()[0]!.write).not.toHaveBeenCalled();
    isLinked.mockRestore();
    isAwaited.mockRestore();
  });
});

describe('stopping or restarting the session under an open pane', () => {
  const exitSends = (owner: ReturnType<typeof fakeOwner>) =>
    owner.send.mock.calls.filter(([channel]) => channel === 'pty:exit:t1');

  it('restartTaskSession tells the pane its attach client is gone', async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await service.restart('t1');
    expect(exitSends(owner)).toHaveLength(1);
    expect(jobsOf(sup.stop)).toContain('job-1');
    expect(ptys.has('t1')).toBe(false);
  });

  it('a restart is told of before its job goes, so that who waits for the session starts it again', async () => {
    const jobs: unknown[] = [];
    service.onRestarting((taskId) => jobs.push([taskId, tasks.get(taskId)?.jobId]));
    await service.restart('t1');
    expect(jobs).toEqual([['t1', 'job-1']]);
    expect(tasks.get('t1')?.jobId).toBeNull();
  });

  it('stopTaskSession (archive, sleep) shows the pane Detached, not re-attaching', async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await service.stop('t1', 'manual');
    expect(exitSends(owner)).toEqual([['pty:exit:t1', { exitCode: 0 }]]);
  });

  it('the pane restart path (restartTaskSession) sends a plain exit', async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await service.restart('t1');
    expect(exitSends(owner)).toEqual([['pty:exit:t1', { exitCode: 0 }]]);
  });

  it('restartAndStartTaskSession (API restart) re-dispatches and tells the pane to re-attach', async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    let stopped!: () => void;
    sup.stop.mockImplementationOnce(() => new Promise<void>((r) => (stopped = r)));
    const restarted = service.restartAndStart('t1');
    await flush();
    expect(exitSends(owner)).toEqual([['pty:exit:t1', { exitCode: 0, reattach: true }]]);
    // The pane answers the exit at once; its start waits for the restart's.
    const reattach = service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await flush();
    expect(ptySpawn).toHaveBeenCalledTimes(1);
    stopped();
    expect(await restarted).toMatchObject({ jobId: 'job-new' });
    await reattach;
    expect(jobsOf(sup.stop)).toContain('job-1');
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
    expect(ptySpawn.mock.calls.at(-1)![1]).toEqual(['attach', 'job-new']);
  });

  it.each([
    ['restart', () => service.restartAndStart('t1', { prompt: 'Go on.' })],
    ['wake', () => service.start('t1')],
  ])('a %s of a task archived while it waited starts nothing and says why', async (_, begin) => {
    let stopped!: () => void;
    sup.stop.mockImplementationOnce(() => new Promise<void>((r) => (stopped = r)));
    const stop = service.stop('t1', 'task_archived');
    const refused = expect(begin()).rejects.toMatchObject({
      code: 'CANCELLED',
      message: expect.stringMatching(/is archived, so nothing was started\. Restore it first/),
    });
    await flush();
    tasks.get('t1')!.archivedAt = '2026-01-04T00:00:00.000Z';
    vi.mocked(broadcast).mockClear();
    stopped();
    await stop;
    await refused;
    expect(sup.dispatch).not.toHaveBeenCalled();
    expect(sup.remove).not.toHaveBeenCalled();
    expect(pendingPrompts.has('t1')).toBe(false);
    // Whoever archived it needs no telling.
    expect(broadcast).not.toHaveBeenCalled();
    // Restored, it starts as ever.
    tasks.get('t1')!.archivedAt = null;
    await service.start('t1');
  });

  it("re-dispatches on a restart with this Dash's settings file; a start only attaches to the listed job", async () => {
    // job-1 is listed in t1's folder, and its state file doesn't say what
    // settings file it starts on, so a start keeps it.
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    expect(sup.dispatch).not.toHaveBeenCalled();
    await service.restartAndStart('t1');
    expect(jobsOf(sup.remove)).toContain('job-1');
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
    // What writeTaskSettings (mocked) returned: <this userData>/task-settings/<id>.json.
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ settingsPath: '/u/task-settings/t1.json' }),
    );
  });

  it('starts fresh after a restart with no transcript, never another conversation in the folder', async () => {
    latestSession.value = 'someone-elses';
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    // s1 never took a turn: no transcript under the test's paths.
    await service.restartAndStart('t1');
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ resumeSessionId: null }),
    );
    latestSession.value = null;
  });

  describe("a task that starts with a copy of its main task's conversation", () => {
    const attach = () =>
      service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    const launched = () => {
      const { resumeSessionId, forkSession } = sup.dispatch.mock.lastCall![0];
      return { resumeSessionId, forkSession };
    };
    const COPY = { resumeSessionId: 'main-session', forkSession: true };
    beforeEach(() => {
      copied.from = 'main-session';
      Object.assign(tasks.get('t1')!, { jobId: null, sessionId: null });
    });
    afterEach(() => {
      Object.assign(copied, { from: null, isThere: true });
      own.sessions = [];
    });
    const FRESH = { resumeSessionId: null, forkSession: false };
    const toasts = () =>
      vi.mocked(broadcast).mock.calls.filter(([channel]) => channel === 'app:toast');

    it("copies it into a session of its own, and never records the main task's as its own", async () => {
      // The job is listed too late for its session's id.
      const listedLate = async (_opts: unknown, call: { created?: (jobId: string) => void }) => {
        call.created?.('job-new');
        return { jobId: 'job-new', sessionId: null };
      };
      sup.dispatch.mockImplementationOnce(listedLate as never);
      await attach();
      expect(launched()).toEqual(COPY);
      expect(tasks.get('t1')).toMatchObject({ jobId: 'job-new', sessionId: null });
    });

    it('copies it again while nobody wrote to the copy, which has no transcript to resume', async () => {
      await attach();
      await service.restartAndStart('t1');
      expect(sup.dispatch).toHaveBeenCalledTimes(2);
      expect(launched()).toEqual(COPY);
    });

    it('goes on in its own session once that has a transcript', async () => {
      own.sessions = ['its-own'];
      Object.assign(tasks.get('t1')!, { jobId: null, sessionId: 'its-own' });
      await attach();
      expect(launched()).toEqual({ resumeSessionId: 'its-own', forkSession: false });
    });

    it('starts a new conversation when asked to, and copies none after that', async () => {
      await attach();
      await service.restartAndStart('t1', { fresh: true });
      expect(launched()).toEqual(FRESH);
      expect(copied.from).toBeNull();
    });

    it('starts fresh once its own conversation is lost, though the one it copied is still there', async () => {
      own.sessions = ['its-own'];
      Object.assign(tasks.get('t1')!, { jobId: null, sessionId: 'its-own' });
      await attach();
      own.sessions = [];
      await service.restartAndStart('t1');
      expect(launched()).toEqual(FRESH);
    });

    it('starts fresh, says so and sends its first prompt when what it was to copy is gone', async () => {
      vi.mocked(broadcast).mockClear();
      copied.isThere = false;
      service.setInitialPrompt('t1', 'Go.');
      await attach();
      expect(launched()).toEqual(FRESH);
      expect(sup.dispatch.mock.lastCall![0]).toMatchObject({ prompt: 'Go.' });
      expect(pendingPrompts.has('t1')).toBe(false);
      expect(toasts()).toEqual([
        ['app:toast', expect.objectContaining({ title: expect.stringMatching(/empty/) })],
      ]);
      // Back in its folder, it is still not the task's any more.
      copied.isThere = true;
      await service.restartAndStart('t1');
      expect(launched()).toEqual(FRESH);
      expect(toasts()).toHaveLength(1);
    });

    it('replaces a sleeping copy nobody wrote to once it has nothing to wake from', async () => {
      await attach();
      const asleep = { id: 'job-new', cwd: '/repo/t1', sessionId: 'unwritten', state: 'stopped' };
      sup.find.mockResolvedValueOnce(asleep as never);
      await service.start('t1');
      expect(sup.dispatch).toHaveBeenCalledTimes(1);
      copied.isThere = false;
      sup.find.mockResolvedValueOnce(asleep as never);
      await service.start('t1');
      expect(jobsOf(sup.remove)).toEqual(['job-new']);
      expect(launched()).toEqual(FRESH);
    });
  });

  it("resumes the folder's newest conversation for a task with none recorded, unless the folder is shared", async () => {
    latestSession.value = 'newest-in-folder';
    Object.assign(tasks.get('t1')!, { jobId: null, sessionId: null });
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ resumeSessionId: 'newest-in-folder' }),
    );
    fresh();
    folder.shared = true;
    Object.assign(tasks.get('t1')!, { jobId: null, sessionId: null });
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ resumeSessionId: null }),
    );
    folder.shared = false;
    latestSession.value = null;
  });

  it("resumes the last of the task's own sessions, not the folder's newest conversation", async () => {
    latestSession.value = 'someone-elses';
    own.sessions = ['s-before-clear', 's-after-clear'];
    Object.assign(tasks.get('t1')!, { jobId: null, sessionId: null });
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ resumeSessionId: 's-after-clear' }),
    );
    own.sessions = [];
    latestSession.value = null;
  });

  it('resumes a session with a transcript, and starts fresh with the prompt when asked', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-restart-'));
    transcript.path = path.join(dir, 's1.jsonl');
    fs.writeFileSync(transcript.path, '{}\n');
    try {
      await service.restartAndStart('t1');
      expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
        expect.objectContaining({ resumeSessionId: 's1', prompt: undefined }),
      );
      tasks.get('t1')!.sessionId = 's1';
      await service.restartAndStart('t1', { fresh: true, prompt: 'Resume: read your state.' });
      expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
        expect.objectContaining({ resumeSessionId: null, prompt: 'Resume: read your state.' }),
      );
    } finally {
      transcript.path = '/nonexistent/transcript.jsonl';
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a fresh restart of a task with no job yet never resumes', async () => {
    latestSession.value = 'someone-elses';
    tasks.get('t1')!.jobId = null;
    await service.restartAndStart('t1', { fresh: true });
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ resumeSessionId: null }),
    );
    latestSession.value = null;
  });

  it('a pane re-attaching over its own client gets no exit', async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    expect(exitSends(owner)).toHaveLength(0);
  });
});

/** Deletes the task's session, with nothing else to do but `steps`. */
const remove = (steps: Partial<Parameters<typeof service.remove<unknown>>[1]> = {}) =>
  service.remove('t1', {
    whileRunning: async () => {},
    wouldNotStop: () => {},
    discard: async () => {},
    ...steps,
  });

describe('a session lifecycle op during a session start', () => {
  beforeEach(() => {
    // A first open: no job yet, so the start dispatches.
    Object.assign(tasks.get('t1')!, { jobId: null });
  });

  it('a kill during the session start spawns no client', async () => {
    const dispatched = holdDispatch();
    const start = service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    await flush();
    void ptys.kill('t1');
    dispatched('job-a');
    await refused;
    expect(ptySpawn).not.toHaveBeenCalled();
    expect(ptys.has('t1')).toBe(false);
  });

  it('delete during a start stops and removes the job it dispatched', async () => {
    const dispatched = holdDispatch();
    const start = service.start('t1');
    await flush();
    const removed = remove();
    dispatched('job-a');
    await Promise.all([start, removed]);
    expect(jobsOf(sup.stop)).toContain('job-a');
    expect(jobsOf(sup.remove)).toContain('job-a');
  });

  it('archive during a start leaves no running job', async () => {
    const dispatched = holdDispatch();
    const start = service.start('t1');
    await flush();
    const stopped = service.stop('t1', 'task_archived');
    dispatched('job-a');
    await Promise.all([start, stopped]);
    expect(jobsOf(sup.stop)).toContain('job-a');
    expect(stoppedRows).toEqual(['t1']);
  });

  it.each([
    ['archive', (before: () => Promise<void>) => service.stop('t1', 'task_archived', before)],
    ['delete', (before: () => Promise<void>) => remove({ whileRunning: before })],
  ])(
    '%s during a start asks what runs once the job is recorded, and again right before it stops, the pane closed',
    async (_what, end) => {
      const dispatched = holdDispatch();
      const start = service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
      await flush();
      const paneOpen: boolean[] = [];
      const before = vi.fn(async () => {
        paneOpen.push(ptys.has('t1'));
        expect(jobsOf(sup.stop)).not.toContain('job-a');
      });
      const ended = end(before);
      await flush();
      expect(before).not.toHaveBeenCalled();
      dispatched('job-a');
      await Promise.allSettled([start, ended]);
      expect(paneOpen).toEqual([true, false]);
      expect(jobsOf(sup.stop)).toContain('job-a');
    },
  );

  it('a start asked for while the task is discarded finds no task, not one in a folder being deleted', async () => {
    tasks.get('t1')!.jobId = 'job-1';
    const folderGone = deferred();
    const removed = remove({
      discard: async () => {
        await folderGone.promise;
        tasks.delete('t1');
        return 'gone';
      },
    });
    await flush();
    const start = service.start('t1');
    const refused = expect(start).rejects.toThrow('Task not found');
    await flush();
    folderGone.resolve();
    await expect(removed).resolves.toBe('gone');
    await refused;
    expect(sup.dispatch).not.toHaveBeenCalled();
  });

  it('delete while the pane attaches leaves no attach client', async () => {
    const dispatched = holdDispatch();
    const start = service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    await flush();
    const removed = remove();
    dispatched('job-a');
    await Promise.allSettled([start, removed]);
    expect(jobsOf(sup.remove)).toContain('job-a');
    expect(ptys.has('t1')).toBe(false);
  });

  it('sleep during a start stops the job it dispatched', async () => {
    const dispatched = holdDispatch();
    const start = service.start('t1');
    await flush();
    const slept = service.stop('t1', 'manual');
    dispatched('job-a');
    await Promise.all([start, slept]);
    expect(jobsOf(sup.stop)).toEqual(['job-a']);
    expect(stoppedRows).toEqual(['t1']);
  });

  it('a start past its deadline undoes the job a late dispatch made, and records nothing', async () => {
    const dispatched = holdDispatch();
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await flush();
    const removed = remove();
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    await removed;
    expect(sup.stop).not.toHaveBeenCalled();
    // The dispatch ignored the abort and lands anyway.
    dispatched('job-a');
    await flush();
    expect(jobsOf(sup.stop)).toEqual(['job-a']);
    expect(jobsOf(sup.remove)).toEqual(['job-a']);
    expect(tasks.get('t1')!.jobId).toBeNull();
  });

  it('a restart past the deadline: the late job is undone, and the next start dispatches afresh', async () => {
    const dispatched = holdDispatch();
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await flush();
    const restarted = service.restart('t1');
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    await restarted;
    dispatched('job-a');
    await flush();
    expect(jobsOf(sup.remove)).toEqual(['job-a']);
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-new' });
    expect(tasks.get('t1')!.jobId).toBe('job-new');
  });

  it('a start past its deadline touches nothing once its held step returns', async () => {
    const check = deferred();
    claude.requireSupportedClaude.mockImplementationOnce(() => check.promise);
    activityMonitor.unregister('t1');
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    check.resolve();
    await flush();
    expect(claude.removeLegacyFolderHooks).not.toHaveBeenCalled();
    expect(activityMonitor.has('t1')).toBe(false);
    expect(sup.find).not.toHaveBeenCalled();
    expect(sup.dispatch).not.toHaveBeenCalled();
  });

  it('a restart-and-start has time for the restart and a whole start', async () => {
    const stop = deferred();
    sup.stop.mockImplementationOnce(() => stop.promise);
    const dispatched = holdDispatch();
    const restarted = service.restartAndStart('t1');
    // The restart's stop takes its whole 15 s, then the start nearly all of its own.
    await vi.advanceTimersByTimeAsync(15_000);
    stop.resolve();
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS - 1_000);
    dispatched('job-b');
    expect(await restarted).toMatchObject({ jobId: 'job-b' });
  });

  it('a start in flight at quit, with sessions stopped on quit, undoes the job it lands with', async () => {
    service.setStopOnQuit(true);
    try {
      const dispatched = holdDispatch();
      const start = service.start('t1');
      const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
      await flush();
      await service.quit();
      dispatched('job-a');
      await refused;
      expect(jobsOf(sup.stop)).toEqual(['job-a']);
      expect(jobsOf(sup.remove)).toEqual(['job-a']);
      expect(tasks.get('t1')!.jobId).toBeNull();
    } finally {
      service.setStopOnQuit(false);
    }
  });

  it('a start in flight at quit, with sessions outliving Dash, records the job it lands with', async () => {
    const dispatched = holdDispatch();
    const start = service.start('t1');
    await flush();
    await service.quit();
    dispatched('job-a');
    expect(await start).toMatchObject({ jobId: 'job-a' });
    expect(sup.stop).not.toHaveBeenCalled();
    expect(tasks.get('t1')!.jobId).toBe('job-a');
  });

  it('an undone dispatch keeps its first prompt for the next start', async () => {
    service.setInitialPrompt('t1', 'Go on.');
    const dispatched = holdDispatch();
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    dispatched('job-a');
    await flush();
    expect(jobsOf(sup.remove)).toEqual(['job-a']);
    await service.start('t1');
    expect(sup.dispatch.mock.lastCall?.[0]).toEqual(expect.objectContaining({ prompt: 'Go on.' }));
  });

  it.each([
    ['cuts its dispatch off', false],
    ['undoes the job it lands with', true],
  ])("a first prompt goes with the next Dash's start when a quit %s", async (_what, lands) => {
    service.setInitialPrompt('t1', 'Go on.');
    service.setStopOnQuit(true);
    const dispatched = holdDispatch();
    const start = service.start('t1');
    start.catch(() => {});
    await flush();
    await service.quit();
    if (lands) {
      dispatched('job-a');
      await expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    }
    fresh();
    await service.start('t1');
    expect(sup.dispatch).toHaveBeenCalledTimes(2);
    expect(sup.dispatch.mock.lastCall?.[0]).toMatchObject({ prompt: 'Go on.' });
  });

  it("a first prompt runs once when Dash quits while its job's session id is looked up", async () => {
    tasks.get('t1')!.sessionId = null;
    service.setInitialPrompt('t1', 'Go on.');
    holdLookup('job-a');
    void service.start('t1');
    await flush();
    await service.quit();
    fresh();
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-a' });
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
    expect(jobsOf(sup.stop)).toEqual([]);
  });

  it('a quit that stops sessions stops a job whose session id is looked up, and keeps it', async () => {
    service.setInitialPrompt('t1', 'Go on.');
    service.setStopOnQuit(true);
    const lookedUp = holdLookup('job-a');
    const start = service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    await flush();
    await service.quit();
    lookedUp('sess-a');
    await refused;
    // An attach would wake it.
    expect(ptySpawn).not.toHaveBeenCalled();
    expect(jobsOf(sup.stop)).toEqual(['job-a']);
    expect(sup.remove).not.toHaveBeenCalled();
    expect(stoppedRows).toEqual(['t1']);
    fresh();
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-a' });
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
  });

  it("a job whose session-id lookup the deadline cuts short stays the task's", async () => {
    activityMonitor.unregister('t1');
    service.setInitialPrompt('t1', 'Go on.');
    holdLookup('job-a');
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    expect(jobsOf(sup.stop)).toEqual([]);
    expect(activityMonitor.getAll()['t1']?.state).toBe('busy');
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-a' });
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
  });

  it("records the job's session id once it is found", async () => {
    tasks.get('t1')!.sessionId = null;
    const lookedUp = holdLookup('job-a');
    const start = service.start('t1');
    await flush();
    expect(tasks.get('t1')).toMatchObject({ jobId: 'job-a', sessionId: null });
    lookedUp('sess-a');
    await start;
    expect(tasks.get('t1')).toMatchObject({ jobId: 'job-a', sessionId: 'sess-a' });
  });

  it("a late dispatch undone after another start sent its prompt doesn't bring the prompt back", async () => {
    service.setInitialPrompt('t1', 'Go on.');
    const dispatched = holdDispatch();
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    await service.start('t1');
    expect(sup.dispatch.mock.lastCall?.[0]).toMatchObject({ prompt: 'Go on.' });
    dispatched('job-a');
    await flush();
    expect(jobsOf(sup.remove)).toEqual(['job-a']);
    await service.restartAndStart('t1');
    expect(sup.dispatch).toHaveBeenCalledTimes(3);
    expect(sup.dispatch.mock.lastCall?.[0].prompt).toBeUndefined();
  });

  it('a restart during a start re-dispatches', async () => {
    const owner = fakeOwner();
    const dispatched = holdDispatch();
    const attach = service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await flush();
    const restarted = service.restart('t1');
    dispatched('job-a');
    await Promise.allSettled([attach, restarted]);
    expect(jobsOf(sup.stop)).toContain('job-a');
    expect(jobsOf(sup.remove)).toContain('job-a');
    // The pane's restart path re-attaches once the restart resolves.
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    expect(sup.dispatch).toHaveBeenCalledTimes(2);
    expect(ptySpawn.mock.calls.at(-1)![1]).toEqual(['attach', 'job-new']);
  });

  it("a kill while a foreign session's attach starts spawns no client", async () => {
    const start = service.attachForeign({
      job: { home: DEFAULT_HOME, id: 'j9' },
      cwd: '/x',
      cols: 80,
      rows: 24,
    });
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    void ptys.kill('session:j9');
    await refused;
    expect(ptySpawn).not.toHaveBeenCalled();
  });
});

describe("a session start's signal", () => {
  /** The signal a supervisor verb's call `n` was given. */
  const signalOf = (fn: { mock: { calls: unknown[][] } }, n = 0) =>
    (fn.mock.calls[n]![1] as { signal?: AbortSignal } | undefined)?.signal;

  it('reaches the lookup and the wake, and the deadline aborts it', async () => {
    sup.find.mockResolvedValueOnce({ cwd: '/wt/t1', sessionId: 's1', state: 'stopped' });
    await service.start('t1');
    expect(signalOf(sup.find)).toBeInstanceOf(AbortSignal);
    expect(signalOf(sup.respawn)).toBe(signalOf(sup.find));
    sup.find.mockImplementationOnce(() => new Promise(() => {}));
    void service.start('t1').catch(() => {});
    await flush();
    const held = signalOf(sup.find, 1)!;
    expect(held.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    expect(held.aborted).toBe(true);
  });

  it('reaches the dispatch, and the deadline aborts it', async () => {
    tasks.get('t1')!.jobId = null;
    holdDispatch();
    void service.start('t1').catch(() => {});
    await flush();
    const signal = signalOf(sup.dispatch)!;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    expect(signal.aborted).toBe(true);
  });
});

describe('a lifecycle op during a wake', () => {
  /** t1's job job-1 is listed, asleep; the wake (respawn) is held. */
  function holdWake() {
    sup.find.mockResolvedValueOnce({ cwd: '/wt/t1', sessionId: 's1', state: 'stopped' });
    const d = deferred();
    sup.respawn.mockImplementationOnce(() => d.promise);
    return d.resolve;
  }

  it('archive during a wake puts the woken job back to sleep', async () => {
    const woken = holdWake();
    const start = service.start('t1');
    await flush();
    const archived = service.stop('t1', 'task_archived');
    woken();
    await Promise.all([start, archived]);
    expect(jobsOf(sup.respawn)).toEqual(['job-1']);
    expect(jobsOf(sup.stop)).toEqual(['job-1']);
    expect(stoppedRows).toEqual(['t1']);
  });

  it('delete during a wake stops and removes the woken job', async () => {
    const woken = holdWake();
    const start = service.start('t1');
    await flush();
    const removed = remove();
    woken();
    await Promise.all([start, removed]);
    expect(jobsOf(sup.stop)).toEqual(['job-1']);
    expect(jobsOf(sup.remove)).toEqual(['job-1']);
  });

  it('a wake that lands past the deadline puts the job back to sleep', async () => {
    const woken = holdWake();
    const start = service.start('t1');
    const late = expect(start).rejects.toThrow(/took longer than/);
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await late;
    woken();
    await flush();
    expect(jobsOf(sup.stop)).toEqual(['job-1']);
  });

  it('a task shelved during a wake by a path that does not wait keeps no running session', async () => {
    const woken = holdWake();
    const start = service.start('t1');
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    await flush();
    tasks.get('t1')!.archivedAt = '2026-11-28T00:00:00Z';
    woken();
    await refused;
    expect(jobsOf(sup.stop)).toEqual(['job-1']);
    expect(sup.remove).not.toHaveBeenCalled();
    expect(stoppedRows).toEqual(['t1']);
  });
});

describe("the model a replaced job's status line reported", () => {
  // A restart rms the job, and the next one may run another model (a model
  // change restarts): until that job's first status line, its old model is a lie.
  beforeEach(() => {
    contextUsageService.stop();
    contextUsageService.updateFromStatusLine('t1', {
      context_window: { context_window_size: 1_000_000, current_usage: null },
      model: { id: 'claude-sonnet-5-5', display_name: 'Sonnet 5.5' },
    });
  });
  const line = () => contextUsageService.getAllStatusLine()['t1'];

  it('is forgotten on a restart that resumes, which keeps the context usage', async () => {
    await service.restart('t1');
    expect(line()?.model).toBeUndefined();
    expect(line()?.contextUsage?.total).toBe(1_000_000);
  });

  it('is forgotten when the job is removed', async () => {
    await remove();
    expect(line()?.model).toBeUndefined();
  });

  it('a stop keeps it: the parked job wakes on the same model', async () => {
    await service.stop('t1', 'manual');
    expect(line()?.model).toBe('Sonnet 5.5');
  });
});

it("a restart forgets the auto-compact window, which the next job's settings may change", async () => {
  const line = (input: number, used_percentage: number) => {
    contextUsageService.updateFromStatusLine('t1', {
      session_id: 's1',
      context_window: {
        context_window_size: 1_000_000,
        total_input_tokens: input,
        current_usage: { input_tokens: input },
        used_percentage,
      },
    });
    return contextUsageService.getAllStatusLine()['t1']?.contextUsage?.window;
  };
  contextUsageService.stop();
  expect(line(336_000, 56)).toBe(600_000);
  await service.restart('t1');
  expect(line(336_000, 100)).toBeUndefined();
});

describe('a task session being removed', () => {
  it('a hook or a listing during removal does not bring the activity entry back', async () => {
    activityMonitor.ensure('t1');
    const stop = deferred();
    sup.stop.mockImplementationOnce(() => stop.promise);
    const removed = remove();
    await flush();
    // The dying session's SessionEnd hook, and the listing the stop triggers.
    expect(service.isHookTarget('t1')).toBe(false);
    activityMonitor.applySupervisor('t1', { state: 'stopped' }, 15_000);
    stop.resolve();
    await removed;
    expect(activityMonitor.has('t1')).toBe(false);
  });

  it("a removal that fails still drops the task's activity entry, and the task goes", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    activityMonitor.ensure('t1');
    sup.remove.mockRejectedValueOnce(new Error('rm failed'));
    const wouldNotStop = vi.fn();
    await expect(remove({ wouldNotStop, discard: async () => 'gone' })).resolves.toBe('gone');
    expect(activityMonitor.has('t1')).toBe(false);
    // It stopped, and only stays listed.
    expect(wouldNotStop).not.toHaveBeenCalled();
  });

  it('says so of a session that would not stop, before the task goes, unless it could be removed', async () => {
    const told: string[] = [];
    const steps = {
      wouldNotStop: () => void told.push('goes on'),
      discard: async () => void told.push('gone'),
    };
    sup.stop.mockRejectedValueOnce(new Error('timed out'));
    sup.remove.mockRejectedValueOnce(new Error('timed out'));
    await remove(steps);
    expect(told).toEqual(['goes on', 'gone']);
    sup.stop.mockRejectedValueOnce(new Error('timed out'));
    await remove(steps);
    expect(told).toEqual(['goes on', 'gone', 'gone']);
  });

  it('hooks are accepted again once the removal is done', async () => {
    await remove();
    tasks.get('t1')!.jobId = 'job-2';
    expect(service.isHookTarget('t1')).toBe(true);
  });
});

describe("the old session's last hook during a restart (not reproduced)", () => {
  // Pinned, not fixed: the old session's SessionEnd fires as `claude stop`
  // ends it, so it lands before the new job's dispatch returns, and that
  // dispatch's busy (a first prompt) comes after it. Only a hook that outlived
  // stop, rm and a whole dispatch could leave the new session idle.
  it("a SessionEnd while the old job stops leaves the new session's turn busy", async () => {
    activityMonitor.ensure('t1');
    const stop = deferred();
    sup.stop.mockImplementationOnce(() => stop.promise);
    const restarted = service.restartAndStart('t1', { prompt: 'Go on.' });
    await flush();
    activityMonitor.setIdle('t1');
    stop.resolve();
    await restarted;
    expect(activityMonitor.getAll().t1?.state).toBe('busy');
  });
});

describe('a page reload or crash', () => {
  it('kills the attach clients the page started, quietly, and leaves the session running', async () => {
    const page = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: page as never });
    ptys.releasePage(page as never);
    expect(procs()[0]!.kill).toHaveBeenCalledWith('SIGTERM');
    expect(ptys.has('t1')).toBe(false);
    expect(page.send).not.toHaveBeenCalled();
    expect(sup.stop).not.toHaveBeenCalled();
  });

  it("leaves another page's attach clients alone", async () => {
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    ptys.releasePage(fakeOwner() as never);
    expect(ptys.has('t1')).toBe(true);
  });

  it('refuses a start that awaited the session across the reload', async () => {
    const page = fakeOwner();
    let found!: () => void;
    sup.find.mockImplementationOnce(
      () => new Promise((r) => (found = () => r({ cwd: '/wt/t1', sessionId: 's1', pid: 7 }))),
    );
    const start = service.attach({ id: 't1', cols: 80, rows: 24, sender: page as never });
    const refused = expect(start).rejects.toThrow(/reloaded/);
    await flush();
    ptys.releasePage(page as never);
    found();
    await refused;
    expect(ptySpawn).not.toHaveBeenCalled();
    // The next page starts as usual.
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: page as never });
    expect(ptys.has('t1')).toBe(true);
  });
});
