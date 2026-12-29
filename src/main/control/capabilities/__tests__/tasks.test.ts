import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import type { LeftBehind } from '@shared/systemHealth';
import type { CreateTaskRunOptions, DeletedTask } from '@main/services/tasks';
import type { ActivityInfo } from '@shared/activity';
import type { CreateTaskInput, LinkedItem, Project, StoredTask, TaskPatch } from '@shared/types';
import { ControlError, createRegistry, type Registry } from '../../registry';
import {
  fakeLookups,
  fakeMessageAddress,
  liveIn,
  fakeMessageLog,
  fakeNoticeBoard,
  makeProject,
  makeTask,
} from '../../__tests__/fixtures';
import { registerProjectCapabilities } from '../projects';
import { IpcError } from '@main/utils/errors';
import { launchOptionsProblem } from '@shared/launchOptions';
import type { LiveSession } from '@main/services/claude';
import type { RemoteControlStatus, Restarted } from '@main/services/session';
import {
  registerTaskCapabilities,
  toTaskView,
  type TaskCapabilityDeps,
  type TaskViewSources,
} from '../tasks';
import { DASH_ACCESS_OFF, ORCHESTRATOR_ACCESS_OFF } from '../../scope';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

const orch = { kind: 'orchestrator' } as const;
const asTask = (taskId: string) => ({ kind: 'task', taskId }) as const;

let projects = [
  makeProject({ id: 'pA' }),
  makeProject({ id: 'pB' }),
  makeProject({ id: 'pArch', archivedAt: '2026-01-02T00:00:00.000Z' }),
];
let tasks: StoredTask[];
const builtInProject = makeProject({
  id: ORCHESTRATOR_PROJECT_ID,
  name: 'Orchestrator',
  isGitRepo: false,
});
let activity: Record<string, ActivityInfo>;
let untrusted: Record<string, string>;
let remoteControl: Record<string, RemoteControlStatus>;
const NO_REMOTE_CONTROL: RemoteControlStatus = { wanted: null, state: 'off', url: null };
let sessions: Map<string, LiveSession>;
let listeners: Array<() => void>;
let taskListeners: Array<() => void>;
/** The fakes, typed loosely so each test can swap an implementation. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let deps: Record<keyof TaskCapabilityDeps, Mock<(...args: any[]) => any>>;
let registry: Registry;
let mirror: { write: Mock; toPlainText: Mock; dispose: Mock };

/** The task lifecycle's own check, which createTask and updateTask run before they write. */
function refuseAsTaskLifecycle(opts: Parameters<typeof launchOptionsProblem>[0]): void {
  const problem = launchOptionsProblem(opts);
  if (problem) throw new IpcError(problem, 'VALIDATION');
}

/** The updates that wrote: a refused one throws before it does. */
const written = () => deps.updateTask.mock.results.filter((r) => r.type === 'return');

function emitActivity(next: Record<string, ActivityInfo>): void {
  activity = next;
  for (const l of [...listeners]) l();
}

beforeEach(() => {
  mirror = { write: vi.fn(), toPlainText: vi.fn(async () => ''), dispose: vi.fn() };
  projects = [
    makeProject({ id: 'pA', gitRemote: 'git@github.com:acme/app.git' }),
    makeProject({ id: 'pB' }),
    makeProject({ id: 'pNoGit', isGitRepo: false }),
    makeProject({ id: 'pArch', archivedAt: '2026-01-02T00:00:00.000Z' }),
  ];
  tasks = [
    makeTask({ id: 'me', projectId: 'pA', dashAccess: true, name: 'Me' }),
    makeTask({
      id: 'child',
      projectId: 'pA',
      parentTaskId: 'me',
      createdByTaskId: 'me',
      name: 'Child',
    }),
    makeTask({ id: 'sibling', projectId: 'pA', name: 'Sibling' }),
    makeTask({ id: 'old', projectId: 'pA', archivedAt: '2026-01-03T00:00:00.000Z' }),
    makeTask({ id: 'other', projectId: 'pB' }),
    makeTask({ id: 'hidden', projectId: 'pArch' }),
  ];
  activity = {};
  untrusted = {};
  remoteControl = {};
  sessions = new Map();
  listeners = [];
  taskListeners = [];
  deps = {
    getListedProjects: vi.fn(() => projects),
    // As the database answers: by id it finds the orchestrator's built-in project too.
    getProject: vi.fn((id: string) => [...projects, builtInProject].find((p) => p.id === id)),
    getTask: vi.fn((id: string) => tasks.find((t) => t.id === id)),
    getTasks: vi.fn((projectId: string) => tasks.filter((t) => t.projectId === projectId)),
    getActivity: vi.fn(() => activity),
    isTurnRunning: vi.fn(() => false),
    getActivityTiming: vi.fn(() => ({})),
    getStatusLine: vi.fn(() => ({})),
    getUntrustedRoot: vi.fn((id: string) => untrusted[id]),
    getRemoteControl: vi.fn((id: string) => remoteControl[id] ?? NO_REMOTE_CONTROL),
    getLiveSessions: vi.fn(() => liveIn(sessions)),
    messageAddress: vi.fn(fakeMessageAddress),
    createMirror: vi.fn(() => mirror),
    messages: fakeMessageLog(),
    notices: fakeNoticeBoard(),
    onActivityChange: vi.fn((l: () => void) => {
      listeners.push(l);
      return () => {
        listeners = listeners.filter((x) => x !== l);
      };
    }),
    onTasksChange: vi.fn((l: () => void) => {
      taskListeners.push(l);
      return () => {
        taskListeners = taskListeners.filter((x) => x !== l);
      };
    }),
    taskDefaults: vi.fn(() => undefined),
    resolveBaseRef: vi.fn(async () => 'origin/main'),
    defaultBaseRef: vi.fn(async (path: string) =>
      path === '/repos/pB' ? 'origin/dev' : 'origin/main',
    ),
    currentBranch: vi.fn(async (): Promise<string | null> => 'live-head'),
    branchExists: vi.fn(async () => true),
    recheckTrust: vi.fn(async (id: string) => !untrusted[id]),
    createTask: vi.fn(async (input: CreateTaskInput, opts: CreateTaskRunOptions) => {
      refuseAsTaskLifecycle({ extraArgs: input.extraArgs, addDirs: input.addDirs, env: input.env });
      const task = makeTask({
        id: 'new',
        projectId: input.projectId,
        name: input.name,
        createdByTaskId: opts.createdByTaskId ?? null,
      });
      tasks.push(task);
      return { task, session: 'started' as const };
    }),
    archiveTask: vi.fn(async (): Promise<LeftBehind | null> => null),
    restoreTask: vi.fn(async () => {}),
    deleteTask: vi.fn(async (): Promise<DeletedTask> => ({ left: null, folderKept: null })),
    assertTakesPrompt: vi.fn(async () => {}),
    restartSession: vi.fn(
      async (): Promise<Restarted> => ({ jobId: 'job-1', promptNotSent: null }),
    ),
    relaunchSession: vi.fn(
      async (id: string): Promise<Restarted | null> =>
        tasks.find((t) => t.id === id)!.jobId ? { jobId: 'job-1', promptNotSent: null } : null,
    ),
    startSession: vi.fn(async () => ({ jobId: 'job-1' })),
    dropPendingPrompt: vi.fn(async (id: string) => {
      const task = tasks.find((t) => t.id === id)!;
      const waiting = task.pendingPrompt;
      task.pendingPrompt = null;
      return waiting;
    }),
    readLogs: vi.fn(async () => ''),
    openTask: vi.fn(),
    getGithubIssue: vi.fn(async (_path: string, n: number) => ({
      provider: 'github' as const,
      id: n,
      title: `Issue ${n}`,
      url: `https://github.com/acme/app/issues/${n}`,
    })),
    getAdoWorkItem: vi.fn(async (_projectId: string, id: number) => ({
      provider: 'ado' as const,
      id,
      title: `Item ${id}`,
      url: `https://dev.azure.com/acme/app/_workitems/edit/${id}`,
      type: 'Bug',
      state: 'New',
    })),
    readLinkedItems: vi.fn(async (_projectId: string, items: LinkedItem[]) => ({
      items: items.map((i) => (i.provider === 'ado' ? { ...i, title: `Item ${i.id}` } : i)),
      unread: [],
      refused: [],
    })),
    linkItems: vi.fn(async (taskId: string) => tasks.find((t) => t.id === taskId)!),
    getPr: vi.fn(async (_projectId: string, n: number) => ({
      number: n,
      title: `PR ${n}`,
      url: `https://github.com/acme/app/pull/${n}`,
      state: 'open' as const,
      provider: 'github' as const,
    })),
    ghRepoUrl: vi.fn(async (): Promise<string | null> => null),
    systemRead: vi.fn(async () => ({ tasks: [] })),
    linkedPrs: vi.fn(() => []),
    linkPr: vi.fn(() => true),
    unlinkPr: vi.fn(() => true),
    updateTask: vi.fn((id: string, patch: TaskPatch) => {
      if (patch.launchOptions) refuseAsTaskLifecycle(patch.launchOptions);
      const task = tasks.find((t) => t.id === id)!;
      if (patch.protected !== undefined) task.protected = patch.protected;
      const { env, ...rest } = patch.launchOptions ?? {};
      Object.assign(task, rest);
      // As main keeps it: names only, never a value.
      if (env) task.env = Object.fromEntries(Object.keys(env).map((k) => [k, 'saved' as const]));
      return task;
    }),
    listAgents: vi.fn(async () => [
      { name: 'reviewer', description: 'Reviews', source: 'project' as const },
    ]),
    // Project capabilities share this deps object.
    sessionConfig: vi.fn(() => undefined),
    configure: vi.fn(async () => {}),
  } as never;
  // The app answers the task lifecycle's refusal with its code's status (appDeps.registryDeps).
  registry = createRegistry(fakeLookups(projects, tasks), {
    errorStatus: (err) => (err instanceof IpcError && err.code === 'VALIDATION' ? 400 : undefined),
  });
  registerProjectCapabilities(registry, deps as never);
  registerTaskCapabilities(registry, deps as never);
});

afterEach(() => {
  vi.useRealTimers();
});

/** A ControlError's status and message, or a failure when the call succeeds. */
async function refusalOf(p: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ControlError) return { status: err.status, message: err.message };
    throw err;
  }
  throw new Error('expected a refusal');
}

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (err) {
    if (err instanceof ControlError) return err.status;
    throw err;
  }
}

const live = (socket: string | null = '/tmp/cc-socks/7.sock'): LiveSession => ({
  pid: 7,
  sessionId: 'sess-1',
  name: 't',
  messagingSocketPath: socket,
  startedAt: null,
  status: 'idle',
});

/** Sources with nothing known, over which a test sets what it needs. */
const sources = (over: Partial<TaskViewSources> = {}): TaskViewSources => ({
  activity: {},
  timing: {},
  statusLine: {},
  untrustedRoot: () => undefined,
  remoteControl: () => NO_REMOTE_CONTROL,
  liveSessionOf: () => undefined,
  messageAddress: fakeMessageAddress,
  ...over,
});

describe('toTaskView', () => {
  const t = makeTask({ id: 't', projectId: 'p' });
  const view = (info: ActivityInfo | undefined, root?: string) =>
    toTaskView(t, sources({ activity: info ? { t: info } : {}, untrustedRoot: () => root }));

  it.each([
    ['busy', 'working'],
    ['idle', 'idle'],
    ['waiting', 'waiting'],
    ['error', 'error'],
    ['stopped', 'stopped'],
  ] as const)('maps activity %s to %s', (state, expected) => {
    expect(view({ state }).state).toBe(expected);
  });

  it('reads a task with no activity as stopped', () => {
    expect(view(undefined).state).toBe('stopped');
  });

  it('reads a task waiting on the trust prompt as needs-trust, whatever the activity', () => {
    const v = view({ state: 'idle' }, '/repo');
    expect(v.state).toBe('needs-trust');
    expect(v.detail).toMatch(/trust/);
  });

  it('carries the monitor detail', () => {
    expect(view({ state: 'waiting', detail: 'permission: Bash' }).detail).toBe('permission: Bash');
  });

  it("gives a live session's socket as its message address, else null", () => {
    const withJob = makeTask({ id: 't', projectId: 'p', jobId: 'job-t' });
    const at = (s: Map<string, LiveSession>, task: StoredTask = withJob) =>
      toTaskView(task, sources({ liveSessionOf: liveIn(s) })).messageAddress;
    expect(at(new Map([['job-t', live()]]))).toBe('uds:/tmp/cc-socks/7.sock');
    expect(at(new Map([['job-t', live(null)]]))).toBeNull();
    expect(at(new Map([['job-other', live()]]))).toBeNull();
    expect(at(new Map([['job-t', live()]]), t)).toBeNull(); // no job
  });

  it('reads a live session the monitor still calls stopped as idle, or working when it is busy', () => {
    const withJob = makeTask({ id: 't', projectId: 'p', jobId: 'job-t' });
    const state = (info: ActivityInfo | undefined, s: LiveSession) =>
      toTaskView(withJob, sources({ activity: info ? { t: info } : {}, liveSessionOf: () => s }))
        .state;
    expect(state({ state: 'stopped' }, live())).toBe('idle');
    expect(state(undefined, live())).toBe('idle');
    expect(state({ state: 'stopped' }, { ...live(), status: 'busy' })).toBe('working');
    expect(state({ state: 'stopped' }, live(null))).toBe('stopped'); // no socket: not reachable
    expect(state({ state: 'waiting' }, live())).toBe('waiting'); // the monitor wins otherwise
  });

  it('marks a bypassPermissions task as needing approval for messages', () => {
    const mode = (permissionMode: StoredTask['permissionMode']) =>
      toTaskView(makeTask({ id: 't', projectId: 'p', permissionMode }), sources()).messaging;
    expect(mode('bypassPermissions')).toBe('needs-approval');
    expect(mode('default')).toBe('direct');
    expect(mode('acceptEdits')).toBe('direct');
  });

  it('names the tool a wait asks about, the live mode, the times, context and cost', () => {
    const v = toTaskView(
      makeTask({ id: 't', projectId: 'p', totalTokens: 1200, totalCostUsd: 0.5 }),
      sources({
        activity: {
          t: {
            state: 'waiting',
            tool: { toolName: 'Bash', label: 'Clean', input: 'rm -rf build' },
            permissionMode: 'default',
          },
        },
        timing: { t: { lastActiveAt: Date.UTC(2026, 0, 2), waitingSince: Date.UTC(2026, 0, 1) } },
        statusLine: {
          t: {
            contextUsage: { used: 50_000, total: 200_000, percentage: 25, window: 200_000 },
            cost: {
              totalCostUsd: 0.12,
              totalDurationMs: 0,
              totalApiDurationMs: 0,
              totalLinesAdded: 0,
              totalLinesRemoved: 0,
            },
            updatedAt: 0,
          },
        },
      }),
    );
    expect(v).toMatchObject({
      state: 'waiting',
      tool: { name: 'Bash', label: 'Clean', input: 'rm -rf build' },
      permissionMode: 'default',
      lastActiveAt: '2026-01-02T00:00:00.000Z',
      waitingSince: '2026-01-01T00:00:00.000Z',
      context: { used: 50_000, total: 200_000, percentage: 25 },
      costUsd: 0.12,
      totalTokens: 1200,
      totalCostUsd: 0.5,
    });
  });

  it("names the auto-compact window the context is a share of, not the model's", () => {
    const usage = { used: 60_000, total: 200_000, percentage: 50 };
    const context = (window: number) => {
      const statusLine = { t: { contextUsage: { ...usage, window }, updatedAt: 0 } };
      return toTaskView(t, sources({ statusLine })).context;
    };
    expect(context(120_000)).toEqual({ ...usage, compactWindow: 120_000 });
    expect(context(200_000)).toEqual(usage);
  });

  it('gives null for what is not known, and no wait start unless waiting', () => {
    const v = toTaskView(
      t,
      sources({
        activity: { t: { state: 'idle' } },
        timing: { t: { lastActiveAt: null, waitingSince: 5 } },
      }),
    );
    expect(v).toMatchObject({
      tool: null,
      permissionMode: null,
      lastActiveAt: null,
      waitingSince: null,
      context: null,
      costUsd: null,
    });
  });
});

describe('projects.list', () => {
  it('lists visible projects with their task defaults', async () => {
    deps.taskDefaults.mockImplementation((path: string) =>
      path === '/repos/pB' ? { dashAccess: true } : undefined,
    );
    const result = (await registry.call(orch, 'projects.list', {})) as Array<{
      id: string;
      defaultBaseRef: string | null;
      dashAccessDefault: boolean;
    }>;
    expect(result.map((p) => p.id)).toEqual(['pA', 'pB', 'pNoGit']);
    expect(result[0]).toMatchObject({ defaultBaseRef: 'origin/main', dashAccessDefault: false });
    expect(result[1]).toMatchObject({ defaultBaseRef: 'origin/dev', dashAccessDefault: true });
  });
});

describe('tasks.list', () => {
  it('gives a task caller only itself and its children', async () => {
    const result = (await registry.call(asTask('me'), 'tasks.list', {})) as Array<{ id: string }>;
    expect(result.map((t) => t.id).sort()).toEqual(['child', 'me']);
  });

  it('gives the orchestrator every visible, non-archived task', async () => {
    const result = (await registry.call(orch, 'tasks.list', {})) as Array<{ id: string }>;
    expect(result.map((t) => t.id).sort()).toEqual(['child', 'me', 'other', 'sibling']);
  });

  it('filters by project and includes archived tasks on request', async () => {
    const result = (await registry.call(orch, 'tasks.list', {
      projectId: 'pA',
      includeArchived: true,
    })) as Array<{ id: string; archived: boolean }>;
    expect(result.map((t) => t.id).sort()).toEqual(['child', 'me', 'old', 'sibling']);
    expect(result.find((t) => t.id === 'old')!.archived).toBe(true);
  });

  it('404s a project outside the scope', async () => {
    expect(await status(registry.call(orch, 'tasks.list', { projectId: 'pArch' }))).toBe(404);
    expect(await status(registry.call(asTask('me'), 'tasks.list', { projectId: 'pB' }))).toBe(404);
  });
});

describe('tasks.wait', () => {
  it('returns at once when the task already matches', async () => {
    activity = { child: { state: 'idle' } };
    const result = await registry.call(orch, 'tasks.wait', { taskId: 'child', until: 'idle' });
    expect(result).toMatchObject({ timedOut: false, task: { id: 'child', state: 'idle' } });
    expect(listeners).toHaveLength(0);
  });

  it('resolves on an activity change that matches', async () => {
    activity = { child: { state: 'busy' } };
    const pending = registry.call(orch, 'tasks.wait', { taskId: 'child', until: 'not-working' });
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    emitActivity({ child: { state: 'busy' } });
    emitActivity({ child: { state: 'waiting', detail: 'permission: Bash' } });
    await expect(pending).resolves.toMatchObject({
      timedOut: false,
      task: { state: 'waiting', detail: 'permission: Bash' },
    });
    expect(listeners).toHaveLength(0);
  });

  it('until change resolves on the first state change', async () => {
    activity = { child: { state: 'idle' } };
    const pending = registry.call(orch, 'tasks.wait', { taskId: 'child', until: 'change' });
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    emitActivity({ child: { state: 'busy' } });
    await expect(pending).resolves.toMatchObject({ timedOut: false, task: { state: 'working' } });
  });

  it('times out with timedOut: true', async () => {
    vi.useFakeTimers();
    activity = { child: { state: 'busy' } };
    const pending = registry.call(orch, 'tasks.wait', {
      taskId: 'child',
      until: 'idle',
      timeoutSec: 5,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pending).resolves.toMatchObject({ timedOut: true, task: { state: 'working' } });
    expect(listeners).toHaveLength(0);
  });

  it('caps the timeout at 110 s', async () => {
    expect(
      await status(
        registry.call(orch, 'tasks.wait', { taskId: 'child', until: 'idle', timeoutSec: 111 }),
      ),
    ).toBe(400);
  });
});

describe('tasks.create', () => {
  it('from a task caller says which task asked and maps new-branch onto a worktree', async () => {
    const result = await registry.call(asTask('me'), 'tasks.create', {
      projectId: 'pA',
      name: 'Write README',
      prompt: 'write a README',
    });
    expect(deps.createTask).toHaveBeenCalledWith(
      {
        projectId: 'pA',
        name: 'Write README',
        kind: 'worktree-new-branch',
        baseRef: 'origin/main',
        pushRemote: false,
        permissionMode: 'auto',
        model: 'default',
        initialPrompt: 'write a README',
        contextPrompt: undefined,
        dashAccess: undefined,
        effort: null,
        agent: null,
        env: undefined,
        denyInsteadOfPrompting: undefined,
      },
      { startSession: true, source: 'api', createdByTaskId: 'me' },
    );
    expect(result).toMatchObject({
      session: 'started',
      task: { id: 'new', createdByTaskId: 'me' },
    });
  });

  it("sends the project's context prompt as context and the API prompt as a one-shot", async () => {
    deps.taskDefaults.mockReturnValue({ contextPrompt: 'Use pnpm.' });
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', prompt: 'go' });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({
      contextPrompt: 'Use pnpm.',
      initialPrompt: 'go',
    });
  });

  it('passes the launch options, leaving folders and flags to the project default when not given', async () => {
    await registry.call(orch, 'tasks.create', {
      projectId: 'pA',
      name: 'x',
      effort: 'ultracode',
      agent: 'reviewer',
      addDir: ['/lib'],
      extraArgs: '--chrome',
    });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({
      effort: 'ultracode',
      agent: 'reviewer',
      addDirs: ['/lib'],
      extraArgs: '--chrome',
    });
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'y' });
    expect(deps.createTask.mock.calls[1]![0]).toMatchObject({
      addDirs: undefined,
      extraArgs: undefined,
    });
  });

  it('refuses a flag Dash owns, a relative folder and an agent the project lacks', async () => {
    const create = (input: object) =>
      registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', ...input });
    expect(await refusalOf(create({ extraArgs: '--dangerously-skip-permissions' }))).toEqual({
      status: 400,
      message:
        'Extra arguments: --dangerously-skip-permissions is set by the Permissions picker; use that instead.',
    });
    expect((await refusalOf(create({ addDir: ['lib'] }))).message).toMatch(/^Folders: lib/);
    expect((await refusalOf(create({ agent: 'ghost' }))).message).toBe(
      'no agent "ghost" in pA: its agents are reviewer',
    );
    expect(tasks.some((t) => t.id === 'new')).toBe(false);
  });

  it("passes a child's env and deny-instead-of-prompting, refusing a code-running key from a task", async () => {
    await registry.call(asTask('me'), 'tasks.create', {
      projectId: 'pA',
      name: 'seat',
      env: ['TEAMWORK_SEAT=seat'],
      denyInsteadOfPrompting: true,
    });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({
      env: { TEAMWORK_SEAT: 'seat' },
      denyInsteadOfPrompting: true,
    });
    expect(
      await status(
        registry.call(asTask('me'), 'tasks.create', {
          projectId: 'pA',
          name: 'x',
          env: ['GIT_SSH_COMMAND=evil'],
        }),
      ),
    ).toBe(403);
    expect(deps.createTask).toHaveBeenCalledTimes(1);
  });

  it("checks the agent against the task's --plugin-dir plugins too, or the project default's", async () => {
    deps.listAgents.mockImplementation(async (_project: Project, dirs: string[]) =>
      dirs.includes('/tw') ? [{ name: 'tw:lead', description: '', source: 'plugin' }] : [],
    );
    const create = (input: object) =>
      registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', ...input });
    await create({ agent: 'tw:lead', extraArgs: '--plugin-dir /tw' });
    expect(deps.listAgents).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'pA' }), [
      '/tw',
    ]);
    deps.taskDefaults.mockReturnValue({ extraArgs: '--plugin-dir=/tw' });
    await create({ agent: 'tw:lead' });
    expect(deps.createTask).toHaveBeenCalledTimes(2);
    expect(await status(create({ agent: 'tw:lead', extraArgs: '' }))).toBe(400);
  });

  it('refuses a task caller creating in another project', async () => {
    expect(
      await status(registry.call(asTask('me'), 'tasks.create', { projectId: 'pB', name: 'x' })),
    ).toBe(404);
    expect(deps.createTask).not.toHaveBeenCalled();
  });

  it('rejects bypassPermissions in the schema', async () => {
    expect(
      await status(
        registry.call(orch, 'tasks.create', {
          projectId: 'pA',
          name: 'x',
          permissionMode: 'bypassPermissions',
        }),
      ),
    ).toBe(400);
    expect(deps.createTask).not.toHaveBeenCalled();
  });

  it('never inherits a bypassPermissions project default', async () => {
    deps.taskDefaults.mockReturnValue({ permissionMode: 'bypassPermissions' });
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x' });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({ permissionMode: 'auto' });
  });

  it("inherits the project's default mode", async () => {
    deps.taskDefaults.mockReturnValue({ permissionMode: 'acceptEdits' });
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x' });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({ permissionMode: 'acceptEdits' });
  });

  it("only an orchestrator names the main task with --under: a task's own goes under its own", async () => {
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', under: 'me' });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({ parentTaskId: 'me' });
    expect(
      await status(
        registry.call(asTask('me'), 'tasks.create', {
          projectId: 'pA',
          name: 'x',
          under: 'sibling',
        }),
      ),
    ).toBe(403);
    expect(deps.createTask).toHaveBeenCalledTimes(1);
  });

  it('an outside orchestrator names no creating task', async () => {
    await registry.call(orch, 'tasks.create', { projectId: 'pB', name: 'x' });
    expect(deps.createTask.mock.calls[0]![1]).toMatchObject({ createdByTaskId: null });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({
      baseRef: 'origin/main', // none named: the project's default branch
    });
  });

  it('maps existing-branch and in-place, and in-place on a non-git project', async () => {
    await registry.call(orch, 'tasks.create', {
      projectId: 'pA',
      name: 'a',
      kind: 'existing-branch',
      branch: 'feat/x',
    });
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'b', kind: 'in-place' });
    await registry.call(orch, 'tasks.create', { projectId: 'pNoGit', name: 'c' });
    const inputs = deps.createTask.mock.calls.map((c) => c[0]);
    expect(inputs[0]).toMatchObject({ kind: 'worktree-existing', branch: 'feat/x' });
    // In place with no branch stays on the project's live HEAD.
    expect(deps.currentBranch).toHaveBeenCalledWith('/repos/pA');
    expect(inputs[1]).toMatchObject({ kind: 'in-place-checkout', branch: 'live-head' });
    expect(inputs[2]).toMatchObject({ kind: 'in-place-no-git' });
  });

  it('400s existing-branch without a branch, and a worktree on a non-git project', async () => {
    expect(
      await status(
        registry.call(orch, 'tasks.create', {
          projectId: 'pA',
          name: 'a',
          kind: 'existing-branch',
        }),
      ),
    ).toBe(400);
    expect(
      await status(
        registry.call(orch, 'tasks.create', { projectId: 'pNoGit', name: 'a', kind: 'new-branch' }),
      ),
    ).toBe(400);
  });
});

describe('an occupied in-place folder', () => {
  // The app maps the db's FolderOccupiedError to 409 (appDeps.registryDeps).
  class Occupied extends Error {}
  const occupied = () =>
    Promise.reject(new Occupied('active task "Busy" already uses this folder'));
  beforeEach(() => {
    registry = createRegistry(fakeLookups(projects, tasks), {
      errorStatus: (err) => (err instanceof Occupied ? 409 : undefined),
    });
    registerTaskCapabilities(registry, deps as never);
  });

  it('refuses tasks.create with 409', async () => {
    deps.createTask.mockImplementation(occupied);
    await expect(
      registry.call(orch, 'tasks.create', { projectId: 'pNoGit', name: 'x' }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining('"Busy"') });
  });

  it('refuses tasks.restore with 409', async () => {
    deps.restoreTask.mockImplementation(occupied);
    expect(await status(registry.call(orch, 'tasks.restore', { taskId: 'old' }))).toBe(409);
  });
});

describe('tasks.create branch checks', () => {
  const create = (input: Record<string, unknown>) =>
    status(registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', ...input }));

  it('400s in place on a detached HEAD without a branch', async () => {
    deps.currentBranch.mockResolvedValue(null);
    expect(await create({ kind: 'in-place' })).toBe(400);
    expect(deps.createTask).not.toHaveBeenCalled();
  });

  it.each(['.', '-f', '--orphan=x', '../x', '/abs', 'a..b', 'HEAD~1', 'a b', 'x.lock'])(
    'rejects the branch %j in the schema',
    async (branch) => {
      expect(await create({ kind: 'in-place', branch })).toBe(400);
      expect(await create({ kind: 'existing-branch', branch })).toBe(400);
      expect(deps.branchExists).not.toHaveBeenCalled();
      expect(deps.createTask).not.toHaveBeenCalled();
    },
  );

  it('400s a branch git does not know', async () => {
    deps.branchExists.mockResolvedValue(false);
    expect(await create({ kind: 'in-place', branch: 'nope' })).toBe(400);
    expect(await create({ kind: 'existing-branch', branch: 'nope' })).toBe(400);
    expect(deps.branchExists).toHaveBeenCalledWith('/repos/pA', 'nope');
    expect(deps.createTask).not.toHaveBeenCalled();
  });
});

describe('archived tasks', () => {
  it('restart, open and wake refuse an archived task', async () => {
    for (const name of ['tasks.restart', 'tasks.open', 'tasks.wake']) {
      await expect(registry.call(orch, name, { taskId: 'old' })).rejects.toMatchObject({
        status: 409,
        message: 'old is archived; restore it first',
      });
    }
    expect(deps.restartSession).not.toHaveBeenCalled();
    expect(deps.startSession).not.toHaveBeenCalled();
    expect(deps.openTask).not.toHaveBeenCalled();
  });
});

describe('a prompt that waits for the next start', () => {
  it('is in the task’s view until it is dropped, for an archived task too', async () => {
    Object.assign(tasks.find((t) => t.id === 'child')!, {
      pendingPrompt: 'Fix it.',
      archivedAt: '2026-01-04T00:00:00.000Z',
    });
    const get = () => registry.call(orch, 'tasks.get', { taskId: 'child' });
    expect(await get()).toMatchObject({ pendingPrompt: 'Fix it.' });
    const long = 'word '.repeat(100);
    tasks.find((t) => t.id === 'child')!.pendingPrompt = long;
    const listed = (await registry.call(orch, 'tasks.list', {
      includeArchived: true,
    })) as {
      id: string;
      pendingPrompt: string;
    }[];
    expect(listed.find((t) => t.id === 'child')!.pendingPrompt).toMatch(/^word .{195}…$/);
    expect(await get()).toMatchObject({ pendingPrompt: long });
    tasks.find((t) => t.id === 'child')!.pendingPrompt = 'Fix it.';
    expect(await registry.call(orch, 'tasks.dropPrompt', { taskId: 'child' })).toMatchObject({
      dropped: 'Fix it.',
      task: { id: 'child', pendingPrompt: null },
    });
    expect(await get()).toMatchObject({ pendingPrompt: null });
    expect(
      await refusalOf(registry.call(orch, 'tasks.dropPrompt', { taskId: 'child' })),
    ).toMatchObject({ status: 409, message: expect.stringMatching(/no prompt waits/) });
    // Main finds, at its turn, that a job has it.
    tasks.find((t) => t.id === 'child')!.pendingPrompt = 'Fix it.';
    deps.dropPendingPrompt.mockResolvedValueOnce(null);
    expect(
      await refusalOf(registry.call(orch, 'tasks.dropPrompt', { taskId: 'child' })),
    ).toMatchObject({ status: 409, message: expect.stringMatching(/already with a session/) });
  });
});

describe('tasks.restart', () => {
  it('restarts now, fresh with a prompt when asked, and returns the task', async () => {
    const result = await registry.call(orch, 'tasks.restart', {
      taskId: 'child',
      fresh: true,
      prompt: 'Resume: read your state.',
    });
    expect(deps.restartSession).toHaveBeenCalledWith('child', {
      fresh: true,
      prompt: 'Resume: read your state.',
    });
    expect(result).toMatchObject({ id: 'child' });
  });

  it('says that an earlier prompt was not sent along, as configure does', async () => {
    const promptNotSent = { why: 'unsure', message: 'Look.', text: 'Fix it.' } as const;
    deps.restartSession.mockResolvedValue({ jobId: 'job-1', promptNotSent });
    deps.relaunchSession.mockResolvedValue({ jobId: 'job-1', promptNotSent });
    for (const [command, input] of [
      ['tasks.restart', {}],
      ['tasks.restart', { whenIdle: true }],
      ['tasks.configure', { effort: 'high' }],
    ] as const) {
      expect(await registry.call(orch, command, { taskId: 'child', ...input })).toMatchObject({
        promptNotSent,
      });
    }
  });

  it('queues a restart of a working task until its turn ends, answering at once', async () => {
    activity = { child: { state: 'busy' } };
    const result = await registry.call(orch, 'tasks.restart', {
      taskId: 'child',
      fresh: true,
      whenIdle: true,
    });
    expect(result).toMatchObject({ queued: true, task: { state: 'working' } });
    expect(deps.restartSession).not.toHaveBeenCalled();
    emitActivity({ child: { state: 'waiting' } });
    expect(deps.restartSession).not.toHaveBeenCalled();
    emitActivity({ child: { state: 'idle' } });
    expect(deps.restartSession).toHaveBeenCalledWith('child', {
      fresh: true,
      prompt: undefined,
      isQueued: true,
    });
    expect(listeners).toHaveLength(0);
    // Once only.
    emitActivity({ child: { state: 'idle' } });
    expect(deps.restartSession).toHaveBeenCalledTimes(1);
  });

  it('restarts an idle task at once with --when-idle', async () => {
    activity = { child: { state: 'idle' } };
    expect(
      await registry.call(orch, 'tasks.restart', { taskId: 'child', whenIdle: true }),
    ).toMatchObject({ queued: false, task: { id: 'child' } });
    expect(deps.restartSession).toHaveBeenCalledTimes(1);
  });

  it('lets a task restart itself only when idle, and a newer queued restart replaces the older', async () => {
    activity = { me: { state: 'busy' } };
    expect(await refusalOf(registry.call(asTask('me'), 'tasks.restart', { taskId: 'me' }))).toEqual(
      {
        status: 403,
        message:
          'a task can restart itself only with --when-idle: a restart now would cut the call making it',
      },
    );
    await registry.call(asTask('me'), 'tasks.restart', { taskId: 'me', whenIdle: true });
    await registry.call(asTask('me'), 'tasks.restart', {
      taskId: 'me',
      whenIdle: true,
      fresh: true,
      prompt: 'go',
    });
    expect(listeners).toHaveLength(1);
    emitActivity({ me: { state: 'idle' } });
    expect(deps.restartSession).toHaveBeenCalledTimes(1);
    expect(deps.restartSession).toHaveBeenCalledWith('me', {
      fresh: true,
      prompt: 'go',
      isQueued: true,
    });
  });

  it('refuses a prompt that can’t go with a waiting one as it is asked, and keeps the restart queued before', async () => {
    activity = { child: { state: 'busy' } };
    const ask = (prompt: string) =>
      registry.call(orch, 'tasks.restart', { taskId: 'child', whenIdle: true, prompt });
    await ask('Go on.');
    deps.assertTakesPrompt.mockRejectedValueOnce(new IpcError('unread', 'CONFLICT'));
    await expect(ask('/code-review')).rejects.toThrow('unread');
    emitActivity({ child: { state: 'idle' } });
    expect(deps.restartSession.mock.calls).toEqual([
      ['child', { fresh: undefined, prompt: 'Go on.', isQueued: true }],
    ]);
  });

  it('queues a self-restart even when no hook has marked the task working yet', async () => {
    activity = { me: { state: 'idle' } };
    expect(
      await registry.call(asTask('me'), 'tasks.restart', { taskId: 'me', whenIdle: true }),
    ).toMatchObject({ queued: true });
    expect(deps.restartSession).not.toHaveBeenCalled();
    // Another task's change, before this turn has been seen, isn't its end.
    emitActivity({ me: { state: 'idle' }, child: { state: 'busy' } });
    expect(deps.restartSession).not.toHaveBeenCalled();
    emitActivity({ me: { state: 'busy' } });
    emitActivity({ me: { state: 'idle' } });
    expect(deps.restartSession).toHaveBeenCalledTimes(1);
  });

  it('drops a queued restart when the task is archived first', async () => {
    activity = { child: { state: 'busy' } };
    await registry.call(orch, 'tasks.restart', { taskId: 'child', whenIdle: true });
    tasks.find((t) => t.id === 'child')!.archivedAt = '2026-01-04T00:00:00.000Z';
    emitActivity({ child: { state: 'stopped' } });
    expect(deps.restartSession).not.toHaveBeenCalled();
    expect(listeners).toHaveLength(0);
  });
});

describe('who may see, steer, archive and delete a task under a main task', () => {
  const OK = 'ok';
  // `made`: created by `creator`, itself under `main`, so beside it there; `sibling` a person's.
  beforeEach(() => {
    const inA = (id: string, over: Partial<StoredTask> = {}) =>
      makeTask({ id, projectId: 'pA', dashAccess: true, ...over });
    tasks.length = 0;
    tasks.push(
      inA('main'),
      inA('creator', { parentTaskId: 'main', createdByTaskId: 'main' }),
      inA('sibling', { parentTaskId: 'main' }),
      inA('made', { parentTaskId: 'main', createdByTaskId: 'creator' }),
      makeTask({
        id: ORCHESTRATOR_TASK_ID,
        projectId: ORCHESTRATOR_PROJECT_ID,
        dashAccess: true,
      }),
    );
  });

  it.each([
    ["the main task's agent", asTask('main'), [OK, OK, OK, 403]],
    ["the creating task's agent", asTask('creator'), [OK, OK, OK, 403]],
    ["a sibling's agent", asTask('sibling'), [404, 404, 404, 403]],
    ['its own agent', asTask('made'), [OK, 403, 403, 403]],
    ["Dash's orchestrator", asTask(ORCHESTRATOR_TASK_ID), [OK, OK, OK, OK]],
    ['an orchestrator outside Dash', orch, [OK, OK, OK, OK]],
  ] as const)('%s: see, steer, archive, delete', async (_who, caller, expected) => {
    const taskId = 'made';
    const answers = [];
    for (const [name, input] of [
      ['tasks.get', { taskId }],
      ['tasks.configure', { taskId, effort: 'low' }],
      ['tasks.archive', { taskId }],
      ['tasks.delete', { taskId }],
    ] as const) {
      answers.push(
        await registry.call(caller, name, input).then(
          () => OK,
          (err: unknown) => (err as ControlError).status,
        ),
      );
    }
    expect(answers).toEqual(expected);
  });

  it('a task never sees the main task it is under, nor steers it', async () => {
    for (const caller of ['creator', 'made'])
      expect(await status(registry.call(asTask(caller), 'tasks.get', { taskId: 'main' }))).toBe(
        404,
      );
  });
});

describe('protected tasks', () => {
  it('refuses every agent archiving or deleting one, naming the protection', async () => {
    tasks.find((t) => t.id === 'child')!.protected = true;
    expect(
      await refusalOf(registry.call(asTask('me'), 'tasks.archive', { taskId: 'child' })),
    ).toEqual({ status: 403, message: 'Child is protected; a person archives it in Dash.' });
    expect(await refusalOf(registry.call(orch, 'tasks.archive', { taskId: 'child' }))).toEqual({
      status: 403,
      message: 'Child is protected; a person archives it in Dash.',
    });
    expect(await refusalOf(registry.call(orch, 'tasks.delete', { taskId: 'child' }))).toEqual({
      status: 403,
      message: 'Child is protected; a person deletes it in Dash.',
    });
    expect(deps.archiveTask).not.toHaveBeenCalled();
    expect(deps.deleteTask).not.toHaveBeenCalled();
  });

  it('creates and configures a task protected, without a restart, and never lifts it', async () => {
    await registry.call(asTask('me'), 'tasks.create', {
      projectId: 'pA',
      name: 'seat',
      protected: true,
    });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({ protected: true });
    tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
    const result = await registry.call(asTask('me'), 'tasks.configure', {
      taskId: 'child',
      protected: true,
    });
    expect(result).toMatchObject({ restarted: false, task: { protected: true } });
    expect(deps.updateTask.mock.calls).toEqual([['child', { protected: true }]]);
    expect(deps.relaunchSession).not.toHaveBeenCalled();
    for (const call of [
      registry.call(orch, 'tasks.configure', { taskId: 'child', protected: false }),
      registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', protected: false }),
    ]) {
      expect(await refusalOf(call)).toMatchObject({
        status: 403,
        message: expect.stringMatching(/^only a person can lift a task's protection/),
      });
    }
    expect(tasks.find((t) => t.id === 'child')!.protected).toBe(true);
  });
});

describe('lifecycle capabilities', () => {
  it('a task cannot archive, restart or delete itself', async () => {
    expect(await status(registry.call(asTask('me'), 'tasks.archive', { taskId: 'me' }))).toBe(403);
    expect(await status(registry.call(asTask('me'), 'tasks.restart', { taskId: 'me' }))).toBe(403);
    expect(await status(registry.call(asTask('me'), 'tasks.delete', { taskId: 'child' }))).toBe(
      403,
    );
    expect(deps.archiveTask).not.toHaveBeenCalled();
    expect(deps.restartSession).not.toHaveBeenCalled();
  });

  it('a task can archive and restart its child', async () => {
    await registry.call(asTask('me'), 'tasks.archive', { taskId: 'child' });
    expect(deps.archiveTask).toHaveBeenCalledWith('child');
    await registry.call(asTask('me'), 'tasks.restart', { taskId: 'child' });
    expect(deps.restartSession).toHaveBeenCalledWith('child', {
      fresh: undefined,
      prompt: undefined,
    });
  });

  it('delete removes the worktree and maps deleteBranch onto both branch flags', async () => {
    await registry.call(orch, 'tasks.delete', { taskId: 'sibling', deleteBranch: true });
    expect(deps.deleteTask).toHaveBeenCalledWith('sibling', {
      deleteWorktreeDir: true,
      deleteLocalBranch: true,
      deleteRemoteBranch: true,
    });
    await registry.call(orch, 'tasks.delete', { taskId: 'child' });
    expect(deps.deleteTask).toHaveBeenLastCalledWith('child', {
      deleteWorktreeDir: true,
      deleteLocalBranch: false,
      deleteRemoteBranch: false,
    });
  });

  it('archive and delete answer with what the task may have left running', async () => {
    const processes = [{ pid: 7, command: 'vite' }];
    const left = { processes, reason: 'Dash could not end it.' };
    const mayStillRun = { message: 'vite (pid 7). Dash could not end it.', processes };
    expect(await registry.call(orch, 'tasks.archive', { taskId: 'child' })).not.toHaveProperty(
      'mayStillRun',
    );
    vi.mocked(deps.archiveTask).mockResolvedValueOnce(left);
    expect(await registry.call(orch, 'tasks.archive', { taskId: 'child' })).toMatchObject({
      id: 'child',
      mayStillRun,
    });
    expect(await registry.call(orch, 'tasks.delete', { taskId: 'child' })).toEqual({});
    vi.mocked(deps.deleteTask).mockResolvedValueOnce({ left, folderKept: null });
    expect(await registry.call(orch, 'tasks.delete', { taskId: 'child' })).toEqual({ mayStillRun });
  });

  it('delete answers with the folder it could not delete, and the branch kept with it', async () => {
    const folderKept = { path: '/wt/child', reason: 'Something still uses a.txt.', branch: 'c-1' };
    vi.mocked(deps.deleteTask).mockResolvedValueOnce({ left: null, folderKept });
    expect(await registry.call(orch, 'tasks.delete', { taskId: 'child' })).toEqual({ folderKept });
  });

  it('open focuses the task in Dash', async () => {
    expect(await registry.call(orch, 'tasks.open', { taskId: 'child' })).toEqual({});
    expect(deps.openTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'child' }));
  });
});

describe('tasks.output', () => {
  it('replays the session log into a terminal and returns its last lines as text', async () => {
    tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
    deps.readLogs.mockResolvedValue('\x1b[2J\x1b[Hone');
    mirror.toPlainText.mockResolvedValue('two\nthree');
    expect(await registry.call(orch, 'tasks.output', { taskId: 'child', lines: 2 })).toEqual({
      text: 'two\nthree',
    });
    expect(deps.readLogs).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'job-c' }));
    expect(mirror.write).toHaveBeenCalledWith('\x1b[2J\x1b[Hone');
    expect(mirror.toPlainText).toHaveBeenCalledWith(2);
    expect(mirror.dispose).toHaveBeenCalled();
  });

  it('disposes the terminal when rendering fails', async () => {
    tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
    mirror.toPlainText.mockRejectedValue(new Error('boom'));
    expect(await status(registry.call(orch, 'tasks.output', { taskId: 'child' }))).toBe(500);
    expect(mirror.dispose).toHaveBeenCalled();
  });

  it('409s a task with no session', async () => {
    expect(await status(registry.call(orch, 'tasks.output', { taskId: 'child' }))).toBe(409);
  });
});

describe('tasks.get', () => {
  it('rechecks a needs-trust task, and only then', async () => {
    await registry.call(orch, 'tasks.get', { taskId: 'child' });
    expect(deps.recheckTrust).not.toHaveBeenCalled();
    untrusted = { child: '/repo' };
    deps.recheckTrust.mockImplementation(async (id: string) => {
      delete untrusted[id];
      return true;
    });
    expect(await registry.call(orch, 'tasks.get', { taskId: 'child' })).toMatchObject({
      state: 'stopped',
    });
  });
});

describe('remote control', () => {
  const connecting: RemoteControlStatus = { wanted: true, state: 'connecting', url: null };

  it('is asked for as a task is created, whose answer says what is so by then', async () => {
    remoteControl = { new: connecting };
    const result = await registry.call(asTask('me'), 'tasks.create', {
      projectId: 'pA',
      name: 'x',
      remoteControl: true,
    });
    expect(deps.createTask.mock.calls[0]![0]).toMatchObject({ remoteControl: true });
    expect(result).toMatchObject({ session: 'started', task: { remoteControl: connecting } });
  });

  it('is told by tasks get as what was asked beside what is so', async () => {
    remoteControl = { child: { wanted: true, state: 'off', url: null } };
    expect(await registry.call(asTask('me'), 'tasks.get', { taskId: 'child' })).toMatchObject({
      remoteControl: { wanted: true, state: 'off', url: null },
    });
  });

  it.each([true, false])(
    'set to %s by tasks configure goes with the relaunch, which says whether it restarted',
    async (on) => {
      const configure = () =>
        registry.call(asTask('me'), 'tasks.configure', { taskId: 'child', remoteControl: on });
      expect(await configure()).toMatchObject({ restarted: false });
      tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
      expect(await configure()).toMatchObject({ restarted: true });
      expect(deps.relaunchSession.mock.calls).toEqual([
        ['child', { remoteControl: on }],
        ['child', { remoteControl: on }],
      ]);
      expect(deps.updateTask).not.toHaveBeenCalled();
    },
  );

  it('that a failed restart did not store is named in the refusal, beside what is kept', async () => {
    deps.relaunchSession.mockRejectedValue(new IpcError('the job stays', 'VALIDATION'));
    const refusal = (input: object) =>
      refusalOf(registry.call(orch, 'tasks.configure', { taskId: 'child', ...input }));
    const dropped = 'Remote Control stays as it was: give it again.';
    expect(await refusal({ effort: 'high', remoteControl: true })).toEqual({
      status: 400,
      message: `the job stays\nThe rest of what you gave is kept for the session's next start. ${dropped}`,
    });
    expect(await refusal({ remoteControl: true })).toMatchObject({
      message: `the job stays\n${dropped}`,
    });
    // Stored by the time the new session failed to start.
    remoteControl = { child: { wanted: true, state: 'off', url: null } };
    expect(await refusal({ effort: 'high', remoteControl: true })).toMatchObject({
      message: "the job stays\nWhat you gave is kept for the session's next start.",
    });
  });
});

describe('tasks.wake', () => {
  const task = (id: string) => tasks.find((t) => t.id === id)!;
  /** startSession as taskSessionService's: records the job; `register` makes it show up in the registry. */
  const starts = (register: boolean) =>
    deps.startSession.mockImplementation(async (id: string) => {
      task(id).jobId = 'job-new';
      if (register) sessions.set('job-new', live());
      return { jobId: 'job-new' };
    });

  it('returns a live session at once, without starting anything', async () => {
    task('child').jobId = 'job-c';
    sessions.set('job-c', live());
    activity = { child: { state: 'busy' } };
    expect(await registry.call(orch, 'tasks.wake', { taskId: 'child' })).toMatchObject({
      timedOut: false,
      task: { id: 'child', state: 'working', messageAddress: 'uds:/tmp/cc-socks/7.sock' },
    });
    expect(deps.startSession).not.toHaveBeenCalled();
  });

  it('starts a stopped session and returns once it is registered', async () => {
    vi.useFakeTimers();
    starts(false);
    const pending = registry.call(orch, 'tasks.wake', { taskId: 'child' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(deps.startSession).toHaveBeenCalledWith('child');
    sessions.set('job-new', live());
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toMatchObject({
      timedOut: false,
      task: { messageAddress: 'uds:/tmp/cc-socks/7.sock' },
    });
  });

  it('times out with timedOut: true and the current view', async () => {
    vi.useFakeTimers();
    starts(false);
    const pending = registry.call(orch, 'tasks.wake', { taskId: 'child', timeoutSec: 5 });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pending).resolves.toMatchObject({
      timedOut: true,
      task: { id: 'child', messageAddress: null },
    });
  });

  it('caps the timeout at 110 s', async () => {
    expect(
      await status(registry.call(orch, 'tasks.wake', { taskId: 'child', timeoutSec: 111 })),
    ).toBe(400);
  });

  it('refuses a task that needs the trust prompt', async () => {
    untrusted = { child: '/repo' };
    expect(await status(registry.call(orch, 'tasks.wake', { taskId: 'child' }))).toBe(409);
    expect(deps.startSession).not.toHaveBeenCalled();
    // Found untrusted by the start itself.
    deps.startSession.mockImplementation(async () => {
      untrusted = { sibling: '/repo' };
      return { needsTrust: '/repo' };
    });
    await expect(registry.call(orch, 'tasks.wake', { taskId: 'sibling' })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('/repo'),
    });
  });

  it('a task cannot wake itself, but can wake its child', async () => {
    expect(await status(registry.call(asTask('me'), 'tasks.wake', { taskId: 'me' }))).toBe(403);
    starts(true);
    expect(await registry.call(asTask('me'), 'tasks.wake', { taskId: 'child' })).toMatchObject({
      timedOut: false,
    });
  });
});

describe('linking issues and work items', () => {
  it('tasks.create links the fetched issue and the work item as the dialog does', async () => {
    const result = await registry.call(orch, 'tasks.create', {
      projectId: 'pA',
      name: 'x',
      issue: '#12',
      workItem: 7,
    });
    expect(deps.getGithubIssue).toHaveBeenCalledWith('/repos/pA', 12);
    expect(deps.readLinkedItems).toHaveBeenCalledWith('pA', [
      expect.objectContaining({ provider: 'github', id: 12 }),
      expect.objectContaining({ provider: 'ado', id: 7 }),
    ]);
    expect(deps.createTask.mock.calls[0]![0].linkedItems).toEqual([
      expect.objectContaining({ provider: 'github', id: 12 }),
      expect.objectContaining({ provider: 'ado', id: 7, title: 'Item 7' }),
    ]);
    expect(result).toMatchObject({ unreadWorkItems: [], leftOutWorkItems: [] });
  });

  it("tasks.create names the work item it couldn't read, and the one it left out, linking none of the latter", async () => {
    deps.readLinkedItems.mockResolvedValueOnce({ items: [], unread: [], refused: [7] });
    expect(
      await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', workItem: 7 }),
    ).toMatchObject({ unreadWorkItems: [], leftOutWorkItems: [7] });
    expect(deps.createTask.mock.calls[0]![0].linkedItems).toBeUndefined();
    const unread = { provider: 'ado', id: 8, title: 'Work item 8', url: '', textUnread: true };
    deps.readLinkedItems.mockResolvedValueOnce({ items: [unread], unread: [8], refused: [] });
    expect(
      await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'y', workItem: 8 }),
    ).toMatchObject({ unreadWorkItems: [8], leftOutWorkItems: [] });
    expect(deps.createTask.mock.calls[1]![0].linkedItems).toEqual([unread]);
  });

  it('tasks.create fails on a connection to fix, with its reason, creating nothing', async () => {
    deps.readLinkedItems.mockRejectedValueOnce(new IpcError('token refused', 'UNAUTHORIZED'));
    await expect(
      registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', workItem: 7 }),
    ).rejects.toMatchObject({ message: 'work item 7: token refused' });
    expect(deps.createTask).not.toHaveBeenCalled();
  });

  it('tasks.create without links passes no linkedItems', async () => {
    await registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x' });
    expect(deps.createTask.mock.calls[0]![0].linkedItems).toBeUndefined();
  });

  it.each([
    ['123', 123],
    ['#123', 123],
    [123, 123],
    ['https://github.com/acme/app/issues/123', 123],
    ['https://github.com/Acme/App/issues/123/', 123],
    ['https://github.com/acme/app/issues/123#issuecomment-1', 123],
  ])('reads the issue %s as #%s', async (issue, n) => {
    await registry.call(orch, 'tasks.link', { taskId: 'sibling', issue });
    expect(deps.getGithubIssue).toHaveBeenCalledWith('/repos/pA', n);
  });

  it("400s an issue URL of another repository, or that isn't an issue", async () => {
    for (const issue of [
      'https://github.com/other/app/issues/1',
      'https://github.com/acme/app/pull/1',
      'abc',
      '0',
    ]) {
      expect(await status(registry.call(orch, 'tasks.link', { taskId: 'sibling', issue }))).toBe(
        400,
      );
    }
    expect(deps.getGithubIssue).not.toHaveBeenCalled();
    expect(deps.linkItems).not.toHaveBeenCalled();
  });

  it.each(['https://ghe.corp.example/acme/app.git', 'git@ghe.corp.example:acme/app.git'])(
    'reads an issue URL of the Enterprise repository gh resolves for the project (%s)',
    async (gitRemote) => {
      projects[0]!.gitRemote = gitRemote;
      deps.ghRepoUrl.mockResolvedValue('https://ghe.corp.example/acme/app');
      const issue = 'https://ghe.corp.example/Acme/App/issues/7';
      await registry.call(orch, 'tasks.link', { taskId: 'sibling', issue });
      expect(deps.ghRepoUrl).toHaveBeenCalledWith('/repos/pA', gitRemote);
      expect(deps.getGithubIssue).toHaveBeenCalledWith('/repos/pA', 7);
    },
  );

  it("reads a fork's issue URL as upstream's, which gh resolves and looks the number up in", async () => {
    deps.ghRepoUrl.mockResolvedValue('https://github.com/up/app');
    await registry.call(orch, 'tasks.link', {
      taskId: 'sibling',
      issue: 'https://github.com/up/app/issues/7',
    });
    expect(deps.getGithubIssue).toHaveBeenCalledWith('/repos/pA', 7);
    await expect(
      registry.call(orch, 'tasks.link', {
        taskId: 'sibling',
        issue: 'https://github.com/acme/app/issues/8',
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: "github.com/acme/app is not pA's repository (https://github.com/up/app)",
    });
    expect(deps.getGithubIssue).toHaveBeenCalledTimes(1);
  });

  it("400s an issue of the same owner/repo on another host than gh's repository", async () => {
    projects[0]!.gitRemote = 'git@ghe.corp.example:acme/app.git';
    deps.ghRepoUrl.mockResolvedValue('https://ghe.corp.example/acme/app');
    for (const host of ['github.com', 'evil.example']) {
      await expect(
        registry.call(orch, 'tasks.link', {
          taskId: 'sibling',
          issue: `https://${host}/acme/app/issues/7`,
        }),
      ).rejects.toMatchObject({
        status: 400,
        message: `${host}/acme/app is not pA's repository (https://ghe.corp.example/acme/app)`,
      });
    }
    expect(deps.getGithubIssue).not.toHaveBeenCalled();
  });

  it('says a project on another forge has no GitHub remote, for a number as for a URL', async () => {
    projects.push(
      makeProject({ id: 'pAdo', gitRemote: 'https://dev.azure.com/acme/app/_git/app' }),
    );
    tasks.push(makeTask({ id: 'onAdo', projectId: 'pAdo' }));
    for (const issue of ['7', 'https://github.com/acme/app/issues/7']) {
      expect(
        await refusalOf(registry.call(orch, 'tasks.link', { taskId: 'onAdo', issue })),
      ).toEqual({ status: 400, message: 'pAdo has no GitHub remote' });
    }
    expect(deps.getGithubIssue).not.toHaveBeenCalled();
  });

  it("says why gh couldn't tell the repository, unless origin names it", async () => {
    const why = 'error connecting to ghe.corp.example';
    deps.ghRepoUrl.mockRejectedValue(new IpcError(why, 'REMOTE'));
    projects[0]!.gitRemote = 'git@ghe.corp.example:acme/app.git';
    const link = (issue: string) => registry.call(orch, 'tasks.link', { taskId: 'sibling', issue });
    await expect(link('https://ghe.corp.example/acme/app/issues/7')).rejects.toThrow(why);
    expect(deps.getGithubIssue).not.toHaveBeenCalled();
    projects[0]!.gitRemote = 'https://github.com/acme/app.git';
    await link('https://github.com/acme/app/issues/7');
    expect(deps.getGithubIssue).toHaveBeenCalledWith('/repos/pA', 7);
  });

  it('404s an issue gh cannot find, with its reason', async () => {
    deps.getGithubIssue.mockRejectedValue(new Error('Could not resolve to an issue'));
    await expect(
      registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', issue: '9' }),
    ).rejects.toMatchObject({ status: 404, message: 'issue #9: Could not resolve to an issue' });
    expect(deps.createTask).not.toHaveBeenCalled();
  });

  it('400s a work item on a project with no Azure DevOps connection', async () => {
    deps.getAdoWorkItem.mockResolvedValue(null);
    await expect(
      registry.call(orch, 'tasks.link', { taskId: 'sibling', workItem: 3 }),
    ).rejects.toMatchObject({ status: 400, message: 'pA has no Azure DevOps connection' });
  });

  it('tasks.link hands the fetched items to linkItems and returns the task', async () => {
    const result = await registry.call(asTask('me'), 'tasks.link', {
      taskId: 'child',
      issue: '5',
    });
    expect(deps.linkItems).toHaveBeenCalledWith('child', [
      expect.objectContaining({ provider: 'github', id: 5 }),
    ]);
    expect(result).toMatchObject({ id: 'child' });
  });

  it('refuses a number no forge could have, before anything is asked of one', async () => {
    const big = String(2 ** 31);
    for (const link of [
      { issue: big },
      { pr: big },
      { pr: `https://github.com/acme/app/pull/${big}` },
      { workItem: 2 ** 31 },
    ]) {
      const call = registry.call(orch, 'tasks.link', { taskId: 'sibling', ...link });
      expect(await status(call)).toBe(400);
    }
  });

  it('tasks.link needs an issue or work item, and refuses an archived task', async () => {
    expect(await status(registry.call(orch, 'tasks.link', { taskId: 'sibling' }))).toBe(400);
    expect(await status(registry.call(orch, 'tasks.link', { taskId: 'old', issue: '1' }))).toBe(
      409,
    );
    expect(deps.linkItems).not.toHaveBeenCalled();
  });
});

describe('linking PRs', () => {
  const gh = (number: number) => ({ provider: 'github', number });

  it.each([
    ['12', 12],
    ['#12', 12],
    [12, 12],
    ['https://github.com/acme/app/pull/12', 12],
    ['https://github.com/Acme/App/pull/12/files', 12],
  ])('tasks.link --pr reads %s as #%s, checks the forge has it and links it', async (pr, n) => {
    const result = await registry.call(orch, 'tasks.link', { taskId: 'sibling', pr });
    expect(deps.getPr).toHaveBeenCalledWith('pA', n);
    expect(deps.linkPr).toHaveBeenCalledWith('sibling', gh(n), {
      title: `PR ${n}`,
      url: `https://github.com/acme/app/pull/${n}`,
      state: 'open',
    });
    expect(deps.linkItems).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 'sibling' });
  });

  it("400s a PR URL of another repository, or that isn't a PR", async () => {
    for (const pr of [
      'https://github.com/other/app/pull/1',
      'https://github.com/acme/app/issues/1',
      'abc',
    ]) {
      expect(await status(registry.call(orch, 'tasks.link', { taskId: 'sibling', pr }))).toBe(400);
    }
    expect(deps.getPr).not.toHaveBeenCalled();
    expect(deps.linkPr).not.toHaveBeenCalled();
  });

  it('takes a PR URL on an SSH-alias project only on the host of the repository gh resolves for the task', async () => {
    projects[0]!.gitRemote = 'git@github-work:acme/app.git';
    const pr = (host: string) => ({ taskId: 'sibling', pr: `https://${host}/acme/app/pull/5` });
    const why = 'none of the git remotes point to a known GitHub host';
    deps.ghRepoUrl.mockRejectedValue(new IpcError(why, 'REMOTE'));
    await expect(registry.call(orch, 'tasks.link', pr('evil.example'))).rejects.toThrow(why);
    deps.ghRepoUrl.mockResolvedValue('https://github.com/acme/app');
    expect(await status(registry.call(orch, 'tasks.link', pr('evil.example')))).toBe(400);
    expect(deps.linkPr).not.toHaveBeenCalled();
    await registry.call(orch, 'tasks.link', pr('github.com'));
    expect(deps.ghRepoUrl).toHaveBeenCalledWith('/tmp/sibling', 'git@github-work:acme/app.git');
    expect(deps.getPr).toHaveBeenCalledWith('pA', 5);
  });

  it('404s a PR the forge has not got, and links nothing else in the call', async () => {
    deps.getPr.mockResolvedValue(null);
    await expect(
      registry.call(orch, 'tasks.link', { taskId: 'sibling', pr: '9', issue: '3' }),
    ).rejects.toMatchObject({ status: 404, message: 'PR #9: pA has no such PR' });
    expect(deps.linkPr).not.toHaveBeenCalled();
    expect(deps.linkItems).not.toHaveBeenCalled();
  });

  it('tasks.unlink takes the link off, and 404s one that was never there', async () => {
    expect(
      await registry.call(orch, 'tasks.unlink', { taskId: 'sibling', pr: '#4' }),
    ).toMatchObject({ id: 'sibling' });
    expect(deps.unlinkPr).toHaveBeenCalledWith('sibling', gh(4));
    deps.unlinkPr.mockReturnValue(false);
    expect(await status(registry.call(orch, 'tasks.unlink', { taskId: 'sibling', pr: 4 }))).toBe(
      404,
    );
  });

  describe("a running session's memory and processes", () => {
    const processes = [
      {
        pid: 7,
        command: 'electron .',
        ageSec: 1,
        memoryBytes: 2,
        processCount: 3,
        leftRunning: false,
      },
    ];
    const get = () => registry.call(orch, 'tasks.get', { taskId: 'child' });
    beforeEach(() => {
      deps.systemRead.mockResolvedValue({
        tasks: [{ taskId: 'child', name: 'Child', memoryBytes: 9, processes }],
      });
    });

    it('are in tasks.get, and in no list', async () => {
      expect(await get()).toMatchObject({ id: 'child', memoryBytes: 9, processes });
      const listed = (await registry.call(orch, 'tasks.list', {})) as object[];
      for (const view of listed) {
        expect(view).not.toHaveProperty('memoryBytes');
        expect(view).not.toHaveProperty('processes');
      }
    });

    it('are unknown for a task with no session, and where the reading fails', async () => {
      const unknown = { id: 'child', memoryBytes: null, processes: [] };
      deps.systemRead.mockResolvedValue({ tasks: [] });
      expect(await get()).toMatchObject(unknown);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      deps.systemRead.mockRejectedValue(new Error('no reading'));
      expect(await get()).toMatchObject(unknown);
    });
  });

  it("tasks.get lists the task's linked PRs", async () => {
    deps.linkedPrs.mockReturnValue([gh(12), { provider: 'github', number: 4 }]);
    expect(await registry.call(orch, 'tasks.get', { taskId: 'child' })).toMatchObject({
      linkedPrs: [gh(12), gh(4)],
    });
    expect(deps.linkedPrs).toHaveBeenCalledWith('child');
  });
});

describe('tasks.watch', () => {
  const task = (id: string) => tasks.find((t) => t.id === id)!;
  const emitTasks = () => {
    for (const l of [...taskListeners]) l();
  };
  /** A stream that collects its lines, and the controller that ends it. */
  function watch(caller: Parameters<Registry['call']>[0], input: Record<string, unknown> = {}) {
    const lines: Array<Record<string, unknown>> = [];
    const ac = new AbortController();
    const done = registry.call(caller, 'tasks.watch', input, {
      emit: (line) => lines.push(line as Record<string, unknown>),
      signal: ac.signal,
    });
    return { lines, ac, done };
  }
  const ids = (lines: Array<Record<string, unknown>>) =>
    lines.map((l) => (l.task as { id?: string } | undefined)?.id ?? `${l.event}:${l.taskId}`);

  it("starts with every watched task's view: the caller's scope, archived ones left out", async () => {
    const all = watch(orch);
    expect(ids(all.lines)).toEqual(['me', 'child', 'sibling', 'other']);
    expect(all.lines[0]).toEqual({
      event: 'task',
      task: toTaskView(task('me'), sources({ activity, liveSessionOf: liveIn(sessions) })),
    });
    const mine = watch(asTask('me'));
    expect(ids(mine.lines)).toEqual(['me', 'child']);
    const projectB = watch(orch, { projectId: 'pB' });
    expect(ids(projectB.lines)).toEqual(['other']);
    for (const w of [all, mine, projectB]) w.ac.abort();
    await Promise.all([all.done, mine.done, projectB.done]);
  });

  it('emits a task again only when its view changes', async () => {
    const w = watch(orch, { taskId: 'child' });
    expect(w.lines).toHaveLength(1);
    emitActivity({});
    emitActivity({ sibling: { state: 'busy' } });
    expect(w.lines).toHaveLength(1);
    emitActivity({ child: { state: 'busy' } });
    emitActivity({ child: { state: 'busy' } });
    expect(w.lines).toHaveLength(2);
    expect(w.lines[1]).toMatchObject({ event: 'task', task: { id: 'child', state: 'working' } });
    w.ac.abort();
    await w.done;
  });

  it('picks up new tasks, and says when one is archived or deleted', async () => {
    const w = watch(orch, { projectId: 'pA' });
    w.lines.length = 0;
    tasks.push(makeTask({ id: 'fresh', projectId: 'pA' }));
    emitTasks();
    task('sibling').archivedAt = '2026-02-01T00:00:00.000Z';
    tasks.splice(tasks.indexOf(task('child')), 1);
    emitTasks();
    expect(ids(w.lines)).toEqual(['fresh', 'removed:child', 'removed:sibling']);
    // A restored task is watched again.
    task('sibling').archivedAt = null;
    emitTasks();
    expect(ids(w.lines).at(-1)).toBe('sibling');
    w.ac.abort();
    await w.done;
  });

  it("re-reads views on a timer, for a session's message address", async () => {
    vi.useFakeTimers();
    const w = watch(orch, { taskId: 'child' });
    task('child').jobId = 'job-c';
    sessions.set('job-c', live());
    await vi.advanceTimersByTimeAsync(2_000);
    expect(w.lines.at(-1)).toMatchObject({
      task: { id: 'child', messageAddress: 'uds:/tmp/cc-socks/7.sock' },
    });
    w.ac.abort();
    await w.done;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends after the removed line when watching one task', async () => {
    const w = watch(orch, { taskId: 'child' });
    task('child').archivedAt = '2026-02-01T00:00:00.000Z';
    emitTasks();
    await expect(w.done).resolves.toBeUndefined();
    expect(ids(w.lines)).toEqual(['child', 'removed:child']);
    expect(listeners).toHaveLength(0);
    expect(taskListeners).toHaveLength(0);
  });

  it('unsubscribes when the stream is aborted', async () => {
    vi.useFakeTimers();
    const w = watch(orch);
    expect(listeners).toHaveLength(1);
    expect(taskListeners).toHaveLength(1);
    w.ac.abort();
    await expect(w.done).resolves.toBeUndefined();
    expect(listeners).toHaveLength(0);
    expect(taskListeners).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    emitActivity({ child: { state: 'busy' } });
    expect(ids(w.lines)).toEqual(['me', 'child', 'sibling', 'other']);
  });

  it("ends with an error once the caller's access is gone", async () => {
    // A task caller: its Dash access turned off, or the task itself removed.
    const mine = watch(asTask('me'));
    task('me').dashAccess = false;
    emitTasks();
    await expect(mine.done).rejects.toMatchObject({ status: 403, message: DASH_ACCESS_OFF });
    task('me').dashAccess = true;
    const gone = watch(asTask('me'));
    tasks.splice(tasks.indexOf(task('me')), 1);
    emitActivity({});
    await expect(gone.done).rejects.toMatchObject({ status: 403 });
    expect(listeners).toHaveLength(0);
    expect(taskListeners).toHaveLength(0);
  });

  it('ends with an error once orchestrator access is turned off, on the next poll', async () => {
    vi.useFakeTimers();
    let allowed = true;
    registry = createRegistry({
      ...fakeLookups(projects, tasks),
      isOrchestratorAllowed: () => allowed,
    });
    registerTaskCapabilities(registry, deps as never);
    const w = watch(orch);
    allowed = false;
    const settled = expect(w.done).rejects.toMatchObject({
      status: 403,
      message: ORCHESTRATOR_ACCESS_OFF,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    await settled;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refuses before streaming: out of scope, archived, both targets, no stream', async () => {
    const refused = async (
      caller: Parameters<Registry['call']>[0],
      input: Record<string, unknown>,
    ) => {
      const w = watch(caller, input);
      const code = await status(w.done);
      expect(w.lines).toEqual([]);
      return code;
    };
    expect(await refused(asTask('me'), { taskId: 'sibling' })).toBe(404);
    expect(await refused(orch, { taskId: 'hidden' })).toBe(404);
    expect(await refused(orch, { projectId: 'pArch' })).toBe(404);
    expect(await refused(orch, { taskId: 'old' })).toBe(409);
    expect(await refused(orch, { taskId: 'child', projectId: 'pA' })).toBe(400);
    expect(await status(registry.call(orch, 'tasks.watch', {}))).toBe(406);
    expect(listeners).toHaveLength(0);
  });
});

it("offers nothing that sends a task's conversation on another account", async () => {
  for (const caller of [orch, asTask('me')]) {
    for (const { name, inputSchema } of registry.listFor(caller)) {
      const { properties = {} } = inputSchema as { properties?: object };
      expect(Object.keys(properties), name).not.toContainEqual(expect.stringMatching(/account/i));
    }
  }
  const switching = { taskId: 'child', extraArgs: '--allow-account-switch' };
  expect(await refusalOf(registry.call(orch, 'tasks.configure', switching))).toMatchObject({
    status: 400,
  });
  expect(deps.relaunchSession).not.toHaveBeenCalled();
});

describe('tasks.configure', () => {
  it('saves only what is given and restarts a task that has a session', async () => {
    tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
    const result = await registry.call(orch, 'tasks.configure', {
      taskId: 'child',
      effort: 'high',
      addDir: ['/lib', ''],
    });
    expect(deps.updateTask).toHaveBeenCalledWith('child', {
      launchOptions: {
        effort: 'high',
        addDirs: ['/lib'],
      },
    });
    expect(deps.relaunchSession).toHaveBeenCalledWith('child', { remoteControl: undefined });
    expect(result).toMatchObject({ restarted: true, task: { effort: 'high', addDirs: ['/lib'] } });
  });

  it("clears with default and '', and saves without a restart when there is no session", async () => {
    const result = await registry.call(orch, 'tasks.configure', {
      taskId: 'sibling',
      effort: 'default',
      extraArgs: '  ',
    });
    expect(deps.updateTask).toHaveBeenCalledWith('sibling', {
      launchOptions: {
        effort: null,
        extraArgs: null,
      },
    });
    expect(result).toMatchObject({ restarted: false });
  });

  it('refuses a task giving another risky flags, which a person may give it', async () => {
    tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
    expect(
      await refusalOf(
        registry.call(asTask('me'), 'tasks.configure', {
          taskId: 'child',
          extraArgs: "--allowedTools 'Bash'",
        }),
      ),
    ).toMatchObject({
      status: 403,
      message: expect.stringMatching(/^a task can't give another task --allowedTools/),
    });
    expect(
      (
        await refusalOf(
          registry.call(asTask('me'), 'tasks.create', {
            projectId: 'pA',
            name: 'x',
            extraArgs: '--mcp-config m.json',
          }),
        )
      ).status,
    ).toBe(403);
    await registry.call(asTask('me'), 'tasks.configure', {
      taskId: 'child',
      extraArgs: '--chrome',
    });
    await registry.call(orch, 'tasks.configure', { taskId: 'child', extraArgs: '--tools Read' });
    expect(deps.updateTask).toHaveBeenCalledTimes(2);
  });

  it("sets a child's env and deny-instead-of-prompting from its parent, keeping its other vars", async () => {
    const child = tasks.find((t) => t.id === 'child')!;
    child.jobId = 'job-c';
    child.env = { SEAT: 'saved', API_URL: 'unreadable' };
    const result = await registry.call(asTask('me'), 'tasks.configure', {
      taskId: 'child',
      env: ['SEAT=lead', 'NOTE=a=b'],
      denyInsteadOfPrompting: true,
    });
    expect(deps.updateTask).toHaveBeenCalledWith('child', {
      launchOptions: {
        env: { SEAT: 'lead', API_URL: null, NOTE: 'a=b' },
        denyInsteadOfPrompting: true,
      },
    });
    expect(result).toMatchObject({ restarted: true, task: { denyInsteadOfPrompting: true } });
    expect((result as { task: Record<string, unknown> }).task).not.toHaveProperty('env');
  });

  it("shows a task's env by name only, and those Dash can't read", async () => {
    tasks.find((t) => t.id === 'child')!.env = { SEAT: 'saved', API_URL: 'unreadable' };
    const shown = await registry.call(orch, 'tasks.get', { taskId: 'child' });
    expect(shown).toMatchObject({ envNames: ['SEAT', 'API_URL'], envUnreadable: ['API_URL'] });
    expect(JSON.stringify(shown)).not.toMatch(/"saved"|"unreadable"/);
  });

  it("removes a var with --unset, drops all with --env '', and replaces them with --env '' and assignments", async () => {
    tasks.find((t) => t.id === 'child')!.env = { SEAT: 'saved', NOTE: 'saved' };
    await registry.call(orch, 'tasks.configure', { taskId: 'child', unset: ['NOTE'] });
    expect(deps.updateTask).toHaveBeenLastCalledWith('child', {
      launchOptions: { env: { SEAT: null } },
    });
    tasks.find((t) => t.id === 'child')!.env = { SEAT: 'saved', NOTE: 'saved' };
    await registry.call(orch, 'tasks.configure', { taskId: 'child', env: [''] });
    expect(deps.updateTask).toHaveBeenLastCalledWith('child', { launchOptions: { env: {} } });
    tasks.find((t) => t.id === 'child')!.env = { SEAT: 'saved', NOTE: 'saved' };
    await registry.call(orch, 'tasks.configure', { taskId: 'child', env: ['', 'TEAM=a'] });
    expect(deps.updateTask).toHaveBeenLastCalledWith('child', {
      launchOptions: { env: { TEAM: 'a' } },
    });
    tasks.find((t) => t.id === 'child')!.env = { SEAT: 'saved', NOTE: 'saved' };
    await registry.call(orch, 'tasks.configure', { taskId: 'child', env: [''], unset: ['NOTE'] });
    expect(deps.updateTask).toHaveBeenLastCalledWith('child', { launchOptions: { env: {} } });
  });

  it('refuses a bare name, removing a var the task lacks or one the call sets, and changes nothing', async () => {
    tasks.find((t) => t.id === 'child')!.env = { SEAT: 'saved' };
    const configure = (input: Record<string, unknown>) =>
      refusalOf(registry.call(orch, 'tasks.configure', { taskId: 'child', ...input }));
    expect(await configure({ env: ['SEAT'] })).toEqual({
      status: 400,
      message: '--env SEAT: write KEY=VALUE',
    });
    expect(await configure({ unset: ['NOTE'] })).toEqual({
      status: 400,
      message: '--unset NOTE: the task has no NOTE',
    });
    expect(await configure({ env: ['SEAT=1'], unset: ['SEAT'] })).toEqual({
      status: 400,
      message: '--unset SEAT: --env sets SEAT in the same call',
    });
    expect(
      await refusalOf(
        registry.call(orch, 'tasks.create', { projectId: 'pA', name: 'x', env: ['SEAT'] }),
      ),
    ).toEqual({ status: 400, message: '--env SEAT: write KEY=VALUE' });
    expect(deps.updateTask).not.toHaveBeenCalled();
    expect(deps.createTask).not.toHaveBeenCalled();
  });

  it("lets a task set a child's var beside a code-running one a person set, which it keeps", async () => {
    tasks.find((t) => t.id === 'child')!.env = { NODE_OPTIONS: 'saved' };
    await registry.call(asTask('me'), 'tasks.configure', { taskId: 'child', env: ['SEAT=lead'] });
    expect(deps.updateTask).toHaveBeenLastCalledWith('child', {
      launchOptions: {
        env: { NODE_OPTIONS: null, SEAT: 'lead' },
      },
    });
  });

  it('refuses env a task may not set: 400 for everyone, 403 for the code-running keys from a task', async () => {
    const configure = (caller: typeof orch | ReturnType<typeof asTask>, env: string[]) =>
      refusalOf(registry.call(caller, 'tasks.configure', { taskId: 'child', env }));
    expect(await configure(orch, ['=1'])).toEqual({
      status: 400,
      message: '--env =1: write KEY=VALUE',
    });
    expect(await configure(orch, ['ANTHROPIC_API_KEY=x'])).toMatchObject({
      status: 400,
      message: expect.stringMatching(/^Environment: ANTHROPIC_API_KEY configures/),
    });
    expect(await configure(asTask('me'), ['NODE_OPTIONS=--require /x.js'])).toMatchObject({
      status: 403,
      message: expect.stringMatching(
        /^a task can't give another task NODE_OPTIONS: NODE_OPTIONS makes a program load code/,
      ),
    });
    // A task never reaches one it didn't create, nor itself.
    expect(
      await status(
        registry.call(asTask('me'), 'tasks.configure', { taskId: 'sibling', env: ['A=1'] }),
      ),
    ).toBe(404);
    expect(
      await status(registry.call(asTask('me'), 'tasks.configure', { taskId: 'me', env: ['A=1'] })),
    ).toBe(403);
    // A person (an outside orchestrator) may.
    await registry.call(orch, 'tasks.configure', { taskId: 'child', env: ['NODE_OPTIONS=--x'] });
    expect(written()).toHaveLength(1);
  });

  it('says it did not restart when the folder now needs trust', async () => {
    tasks.find((t) => t.id === 'child')!.jobId = 'job-c';
    deps.relaunchSession.mockResolvedValueOnce({ needsTrust: '/lib' });
    expect(
      await registry.call(orch, 'tasks.configure', { taskId: 'child', addDir: ['/lib'] }),
    ).toMatchObject({ restarted: false });
  });

  it('refuses blocked flags, an empty change, and a task configuring itself', async () => {
    expect(
      await refusalOf(
        registry.call(orch, 'tasks.configure', { taskId: 'child', extraArgs: '--settings x' }),
      ),
    ).toMatchObject({
      status: 400,
      message: expect.stringMatching(/^Extra arguments: --settings/),
    });
    expect(
      (await refusalOf(registry.call(orch, 'tasks.configure', { taskId: 'child' }))).status,
    ).toBe(400);
    expect(
      await status(registry.call(asTask('me'), 'tasks.configure', { taskId: 'me', effort: 'low' })),
    ).toBe(403);
    expect(written()).toEqual([]);
  });
});

describe('projects.configure', () => {
  it('writes what is given, checked like a task, and gives the project back', async () => {
    const result = await registry.call(orch, 'projects.configure', {
      projectId: 'pA',
      appendSystemPrompt: 'Use pnpm.',
      addDir: ['/lib'],
    });
    const projectDeps = deps as unknown as { configure: Mock };
    expect(projectDeps.configure).toHaveBeenCalledWith(projects[0]!.path, {
      appendSystemPrompt: 'Use pnpm.',
      addDirs: ['/lib'],
    });
    expect(result).toMatchObject({ id: 'pA' });
    expect(
      (
        await refusalOf(
          registry.call(orch, 'projects.configure', { projectId: 'pA', extraArgs: '-p' }),
        )
      ).message,
    ).toMatch(/^Extra arguments: -p works only with --print/);
  });
});

describe("Dash's orchestrator task", () => {
  const asOrchestratorTask = asTask(ORCHESTRATOR_TASK_ID);

  beforeEach(() => {
    tasks.push(
      makeTask({
        id: ORCHESTRATOR_TASK_ID,
        projectId: ORCHESTRATOR_PROJECT_ID,
        name: 'Orchestrator',
        dashAccess: true,
        protected: true,
      }),
    );
  });

  it("links to itself only what its folder has: it says there's no forge, not that its project is missing", async () => {
    expect(
      await refusalOf(
        registry.call(asOrchestratorTask, 'tasks.link', {
          taskId: ORCHESTRATOR_TASK_ID,
          issue: '7',
        }),
      ),
    ).toEqual({ status: 400, message: 'Orchestrator has no GitHub remote' });
    deps.getAdoWorkItem.mockResolvedValue(null);
    expect(
      await refusalOf(
        registry.call(asOrchestratorTask, 'tasks.link', {
          taskId: ORCHESTRATOR_TASK_ID,
          workItem: 3,
        }),
      ),
    ).toEqual({ status: 400, message: 'Orchestrator has no Azure DevOps connection' });
    expect(deps.getGithubIssue).not.toHaveBeenCalled();
  });

  it("is refused a project's launch defaults it may not give a task, as tasks.create refuses them", async () => {
    const risky = '--mcp-config m.json';
    const create = await refusalOf(
      registry.call(asOrchestratorTask, 'tasks.create', {
        projectId: 'pA',
        name: 'x',
        extraArgs: risky,
      }),
    );
    const configure = await refusalOf(
      registry.call(asOrchestratorTask, 'projects.configure', {
        projectId: 'pA',
        extraArgs: risky,
      }),
    );
    expect(create).toMatchObject({
      status: 403,
      message: expect.stringMatching(/^a task can't give another task --mcp-config/),
    });
    expect(configure).toEqual({
      status: 403,
      message: create.message.replace('Task settings', 'Project settings'),
    });
    const projectDeps = deps as unknown as { configure: Mock };
    expect(projectDeps.configure).not.toHaveBeenCalled();
    // The orchestrator outside Dash, as a person's agent, keeps setting them.
    await registry.call(orch, 'projects.configure', { projectId: 'pA', extraArgs: risky });
    expect(projectDeps.configure).toHaveBeenCalledTimes(1);
  });

  describe('no other caller reaches it', () => {
    const target = { taskId: ORCHESTRATOR_TASK_ID };
    // The person's own agent outside Dash, an ordinary task with Dash access,
    // and a task the orchestrator itself created.
    const others = () => {
      tasks.push(
        makeTask({
          id: 'orchChild',
          projectId: 'pA',
          dashAccess: true,
          parentTaskId: ORCHESTRATOR_TASK_ID,
        }),
      );
      return [orch, asTask('me'), asTask('orchChild')];
    };
    /** Every service port a call could reach: none is touched by a refused one. */
    const touched = () =>
      Object.entries(deps)
        .filter(([name, fn]) => !name.startsWith('get') && vi.isMockFunction(fn))
        .filter(([, fn]) => fn.mock.calls.length > 0)
        .map(([name]) => name);

    it('nor steers it: message, reply, restart, wake, configure, link, open, archive, restore, delete', async () => {
      const steering: Array<[string, Record<string, unknown>]> = [
        ['tasks.message', { ...target, text: 'stop' }],
        ['tasks.reply', { ...target, messageId: 'm1' }],
        ['tasks.restart', target],
        ['tasks.wake', target],
        ['tasks.configure', { ...target, model: 'opus' }],
        ['tasks.link', { ...target, issue: '7' }],
        ['tasks.open', target],
        ['tasks.archive', target],
        ['tasks.restore', target],
        ['tasks.delete', target],
      ];
      for (const caller of others()) {
        for (const [name, input] of steering) {
          const refusal = await refusalOf(registry.call(caller, name, input)).catch(() => null);
          // tasks.delete is the orchestrator's alone: a task is refused it by role first.
          const expected =
            name === 'tasks.delete' && caller.kind === 'task'
              ? { status: 403, message: 'tasks.delete is only for orchestrator callers' }
              : { status: 404, message: 'task not found' };
          expect({ name, caller, refusal }).toEqual({ name, caller, refusal: expected });
        }
      }
      expect(touched()).toEqual([]);
    });

    it('nor reads it: get, output, wait, a watch of it, and it is in no list', async () => {
      for (const caller of others()) {
        for (const [name, input] of [
          ['tasks.get', target],
          ['tasks.output', target],
          ['tasks.wait', { ...target, until: 'idle' }],
        ] as const) {
          expect({ name, refusal: await refusalOf(registry.call(caller, name, input)) }).toEqual({
            name,
            refusal: { status: 404, message: 'task not found' },
          });
        }
        const sink = { emit: vi.fn(), signal: new AbortController().signal };
        expect(await refusalOf(registry.call(caller, 'tasks.watch', target, sink))).toEqual({
          status: 404,
          message: 'task not found',
        });
        expect(sink.emit).not.toHaveBeenCalled();
        const listed = (await registry.call(caller, 'tasks.list', {})) as Array<{ id: string }>;
        expect(listed.map((t) => t.id)).not.toContain(ORCHESTRATOR_TASK_ID);
      }
    });

    it('nor addresses its project: list, watch, create or configure there', async () => {
      const project = { projectId: ORCHESTRATOR_PROJECT_ID };
      const sink = { emit: vi.fn(), signal: new AbortController().signal };
      for (const caller of others()) {
        for (const [name, input] of [
          ['tasks.list', project],
          ['tasks.watch', project],
          ['tasks.create', { ...project, name: 'x' }],
        ] as const) {
          expect({
            name,
            refusal: await refusalOf(registry.call(caller, name, input, sink)),
          }).toEqual({ name, refusal: { status: 404, message: 'project not found' } });
        }
      }
      expect(
        await refusalOf(
          registry.call(orch, 'projects.configure', { ...project, appendSystemPrompt: 'x' }),
        ),
      ).toEqual({ status: 404, message: 'project not found' });
      expect(touched()).toEqual([]);
    });
  });

  it('is refused archiving itself, and no other caller can reach it to archive or delete', async () => {
    const self = { taskId: ORCHESTRATOR_TASK_ID };
    expect(await refusalOf(registry.call(asOrchestratorTask, 'tasks.archive', self))).toEqual({
      status: 403,
      message: 'a task cannot tasks.archive itself',
    });
    for (const caller of [orch, asTask('me')]) {
      expect((await refusalOf(registry.call(caller, 'tasks.archive', self))).status).toBe(404);
    }
    expect((await refusalOf(registry.call(orch, 'tasks.delete', self))).status).toBe(404);
    expect(deps.archiveTask).not.toHaveBeenCalled();
    expect(deps.deleteTask).not.toHaveBeenCalled();
  });
});
