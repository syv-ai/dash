import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import type { Task } from '@shared/types';
import type { DispatchCall } from '../SupervisorService';
import { emptyHomeFolder } from './helpers/emptyHomeFolder';

// What the PTY registry promises its callers: spawn env, owner, teardown and quit.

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
    find: vi.fn(async (): Promise<unknown> => ({ cwd: '/wt/t1', sessionId: 's1', pid: 7 })),
    dispatch: vi.fn(async (_opts: unknown, call: DispatchCall) => {
      call.created?.('job-new');
      return { jobId: 'job-new', sessionId: 'sess-new' };
    }),
    stop: vi.fn(async (_job: { id: string }) => {}),
    remove: vi.fn(async () => {}),
    respawn: vi.fn(async () => {}),
    // Its state file can't say what it starts with: the job is kept.
    launchOf: vi.fn(async (): Promise<undefined> => undefined),
    noteRemoteControl: async () => {},
  };
});
vi.mock('../SupervisorService', () => ({
  DispatchError: sup.DispatchError,
  supervisorService: sup,
}));

const tasks = new Map<string, Task>();
const db = vi.hoisted(() => ({
  stopped: [] as string[],
  withSessions: [] as { id: string; name: string; jobId: string | null; shelved: boolean }[],
}));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getListedProjects: () => [],
    getTaskRemoteControl: () => null,
    getTask: (id: string) => tasks.get(id),
    getSpareTranscript: () => null,
    readTaskEnv: () => ({ env: {}, unreadable: [] }),
    setTaskSession: () => {},
    getPendingPrompt: () => null,
    getOwedCopy: () => null,
    markTaskSessionStopped: (id: string) => db.stopped.push(id),
    isTaskShelved: () => false,
    getTasksWithSessions: () => db.withSessions,
    sharesTranscriptDir: () => false,
    setTaskSettingsGeneration: () => {},
    getTaskSessions: () => [],
  },
}));
vi.mock('@main/services/claude/legacyFolderHooks', () => ({ removeLegacyFolderHooks: () => {} }));
vi.mock('@main/services/claude/taskHooks', () => ({
  taskContextHook: () => ({ type: 'command', command: 'true' }),
  buildTaskHooks: () => ({ hooks: {}, statusLine: { type: 'command', command: 'status' } }),
}));
vi.mock('../taskSettings', () => ({
  TASK_SETTINGS_GENERATION: 1,
  writeTaskSettings: (id: string) => `/u/task-settings/${id}.json`,
}));
vi.mock('../CpuBudgetService', () => ({ cpuBudgetService: { sessionStart: () => [] } }));
vi.mock('../CommandPriorityService', () => ({
  commandPriorityService: { sessionStart: () => [] },
}));
vi.mock('../taskSkills', () => ({ syncTaskSkills: () => {} }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
  findLatestSessionId: () => null,
  requireSupportedClaude: async () => {},
}));
vi.mock('@main/services/claude/claudeEnv', () => ({
  buildClaudeEnv: () => ({ DASH_TEST: '1' }),
  buildSessionEnv: () => ({}),
  getDefaultEffort: () => null,
  setClaudeEnvVars: () => {},
  setSyncShellEnv: () => {},
  setDefaultEffort: () => {},
}));
/** Whether Claude Code trusts a folder; `held` makes the next check wait for the test. */
const trust = vi.hoisted(() => ({
  trusted: false,
  held: null as Promise<boolean> | null,
}));
vi.mock('@main/services/claude/claudePaths', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isWorkspaceTrusted: async () => {
    const held = trust.held;
    trust.held = null;
    return held ?? trust.trusted;
  },
}));

type FakeProc = {
  file: string;
  options: { env: Record<string, string>; cwd: string };
  write: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  onData(cb: (d: string) => void): { dispose(): void };
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): { dispose(): void };
  emit(data: string): void;
  exit(exitCode?: number): void;
};

const spawned: FakeProc[] = [];
const ptySpawn = vi.fn((file: string, _args: unknown, options: FakeProc['options']): FakeProc => {
  const data = new Set<(d: string) => void>();
  const exits = new Set<(e: { exitCode: number; signal?: number }) => void>();
  const proc: FakeProc = {
    file,
    options,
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
    exit: (exitCode = 0) => [...exits].forEach((cb) => cb({ exitCode })),
  };
  spawned.push(proc);
  return proc;
});

import { TaskSessionService } from '../TaskSessionService';
import { PtyRegistry } from '../PtyRegistry';

import { activityMonitor } from '../ActivityMonitor';
import { contextUsageService } from '@main/services/claude';

const PORTS = { sessionAccess: () => null, taskListChanged: () => {} };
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

function fakeOwner() {
  return { send: vi.fn(), isDestroyed: () => false };
}
type Owner = ReturnType<typeof fakeOwner>;
const sent = (owner: Owner, channel: string) =>
  owner.send.mock.calls.filter(([c]) => c === channel).map(([, payload]) => payload);

const flush = () => vi.advanceTimersByTimeAsync(0);
/** Past the output batch window (ptyOutputBatcher). */
const batched = () => vi.advanceTimersByTimeAsync(20);

pinPlatform('linux');

emptyHomeFolder();

beforeEach(() => {
  vi.useFakeTimers();
  fresh();
  tasks.clear();
  spawned.length = 0;
  ptySpawn.mockClear();
  for (const fn of [sup.find, sup.dispatch, sup.stop, sup.remove]) fn.mockClear();
  db.stopped.length = 0;
  db.withSessions = [];
  trust.trusted = false;
  trust.held = null;
  service.setStopOnQuit(false);
  tasks.set('t1', {
    id: 't1',
    projectId: 'p1',
    name: 'T1',
    path: '/wt/t1',
    jobId: 'job-1',
    sessionId: 's1',
    totalTokens: 0,
    previousPath: null,
    addDirs: [],
    env: {},
  } as unknown as Task);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the trust prompt', () => {
  /** A start Claude Code refuses as untrusted, so the pane runs the prompt. */
  async function refuseAsUntrusted(): Promise<void> {
    tasks.get('t1')!.jobId = null;
    sup.dispatch.mockRejectedValueOnce(
      new sup.DispatchError('refused', 'Workspace not trusted. Run `claude` in /wt/t1 once.'),
    );
    expect(await service.start('t1')).toEqual({ needsTrust: '/wt/t1' });
  }

  it('accepted: true, with no exit event, and the prompt process ended', async () => {
    await refuseAsUntrusted();
    const owner = fakeOwner();
    const accepted = service.runTrustPrompt({
      id: 't1',
      cols: 80,
      rows: 24,
      sender: owner as never,
    });
    await flush();
    const prompt = spawned[0]!;
    expect(prompt.options.cwd).toBe('/wt/t1');
    expect(ptys.has('t1')).toBe(true);
    trust.trusted = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(await accepted).toBe(true);
    expect(prompt.kill).toHaveBeenCalledWith('SIGTERM');
    expect(ptys.has('t1')).toBe(false);
    expect(sent(owner, 'pty:exit:t1')).toEqual([]);
  });

  it('exits first: false, with no exit event', async () => {
    await refuseAsUntrusted();
    const owner = fakeOwner();
    const declined = service.runTrustPrompt({
      id: 't1',
      cols: 80,
      rows: 24,
      sender: owner as never,
    });
    await flush();
    spawned[0]!.exit(1);
    expect(await declined).toBe(false);
    expect(ptys.has('t1')).toBe(false);
    expect(sent(owner, 'pty:exit:t1')).toEqual([]);
  });

  it('killed while it awaits: false, and no prompt spawned', async () => {
    await refuseAsUntrusted();
    let answer!: (trusted: boolean) => void;
    trust.held = new Promise((r) => (answer = r));
    const declined = service.runTrustPrompt({ id: 't1', cols: 80, rows: 24 });
    await flush();
    void ptys.kill('t1');
    answer(false);
    expect(await declined).toBe(false);
    expect(ptySpawn).not.toHaveBeenCalled();
  });
});

describe('an attach client', () => {
  const shield = ' ▐▛███▜▌\n▝▜█████▛▘\n  ▘▘ ▝▝  \n';

  it("shows the banner with Dash's 7 in place of Claude's shield", async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    spawned[0]!.emit(shield);
    await batched();
    const [shown] = sent(owner, 'pty:data:t1') as string[];
    expect(shown).toContain('▛▘▌▌▌▌');
    expect(shown).not.toContain('▐▛███▜▌');
  });

  it("a replaced client's output never reaches the pane", async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    const old = spawned[0]!;
    old.kill.mockImplementation(() => {}); // still exiting while the new one starts
    const next = service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    old.emit('from the old client\r\n');
    old.exit();
    await next;
    spawned[1]!.emit('from the new one\r\n');
    await vi.advanceTimersByTimeAsync(2_100); // past the banner filter's wait
    const shown = (sent(owner, 'pty:data:t1') as string[]).join('');
    expect(shown).toContain('from the new one');
    expect(shown).not.toContain('from the old client');
    expect(sent(owner, 'pty:exit:t1')).toEqual([]);
  });

  it('exiting by itself sends its exit, after its output', async () => {
    const owner = fakeOwner();
    await service.attach({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    spawned[0]!.emit(shield);
    spawned[0]!.exit(3);
    expect(owner.send.mock.calls.map(([c]) => c)).toEqual(['pty:data:t1', 'pty:exit:t1']);
    expect(sent(owner, 'pty:exit:t1')).toEqual([{ exitCode: 3 }]);
    expect(ptys.has('t1')).toBe(false);
  });
});

function spawnPlain(id: string, kind: 'shell' | 'service', owner: Owner | null): void {
  ptys.spawn({
    id,
    kind,
    file: '/bin/sh',
    args: [],
    cwd: '/tmp',
    cols: 80,
    rows: 24,
    env: {},
    owner: owner as never,
    taskId: 't1',
  });
}

/** An agent, a shell and a service, all owned by `owner`. */
async function spawnEveryKind(owner: Owner | null): Promise<void> {
  const sender = (owner ?? undefined) as never;
  await service.attach({ id: 't1', cols: 80, rows: 24, sender });
  spawnPlain('shell:t1', 'shell', owner);
  spawnPlain('service:t1:web', 'service', owner);
  expect(spawned).toHaveLength(3);
}

describe('removing a PTY', () => {
  it('a window closing ends every kind it owns, and leaves the rest', async () => {
    const owner = fakeOwner();
    await spawnEveryKind(owner);
    spawnPlain('shell:t2', 'shell', null);
    ptys.killByOwner(owner as never);
    expect(spawned.slice(0, 3).map((p) => p.kill.mock.calls)).toEqual([
      [['SIGTERM']],
      [['SIGHUP']],
      [['SIGTERM']],
    ]);
    expect(['t1', 'shell:t1', 'service:t1:web'].some((id) => ptys.has(id))).toBe(false);
    expect(ptys.has('shell:t2')).toBe(true);
  });

  it("a shell or service's activity and context usage go by its id; an agent's session keeps them", async () => {
    await spawnEveryKind(null);
    const activity = vi.spyOn(activityMonitor, 'unregister');
    const context = vi.spyOn(contextUsageService, 'unregister');
    for (const id of ['t1', 'shell:t1', 'service:t1:web']) void ptys.kill(id);
    expect(activity.mock.calls).toEqual([['shell:t1'], ['service:t1:web']]);
    expect(context.mock.calls).toEqual([['shell:t1'], ['service:t1:web']]);
  });
});

describe('quit', () => {
  it('ends every kind; sessions run on', async () => {
    await spawnEveryKind(null);
    db.withSessions = [{ id: 't1', name: 'T1', jobId: 'job-1', shelved: false }];
    await service.quit();
    expect(spawned.map((p) => p.kill.mock.calls.length)).toEqual([1, 1, 1]);
    expect(['t1', 'shell:t1', 'service:t1:web'].some((id) => ptys.has(id))).toBe(false);
    expect(sup.stop).not.toHaveBeenCalled();
  });

  it('with stop-on-quit, stops and marks each job but a shelved one', async () => {
    service.setStopOnQuit(true);
    db.withSessions = [
      { id: 't1', name: 'T1', jobId: 'job-1', shelved: false },
      { id: 't2', name: 'T2', jobId: 'job-2', shelved: true },
      { id: 't3', name: 'T3', jobId: null, shelved: false },
    ];
    await service.quit();
    expect(sup.stop.mock.calls.map(([job]) => job.id)).toEqual(['job-1']);
    expect(db.stopped).toEqual(['t1']);
  });
});
