import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import type { Task } from '@shared/types';
import { taskTag } from '@main/utils/taskTag';
import type { DispatchCall } from '../SupervisorService';
import { emptyHomeFolder } from './helpers/emptyHomeFolder';
import { PtyRegistry } from '../PtyRegistry';
import { TaskSessionService } from '../TaskSessionService';
import { buildDispatchArgs } from '../supervisorSession';
import {
  DEFAULT_ORCHESTRATOR_PROMPT,
  ORCHESTRATOR_PROJECT_ID,
  ORCHESTRATOR_TASK_ID,
} from '@shared/orchestrator';

// The lifecycle reaches the control API's per-task access through a port main.ts
// sets (setSessionAccess), never by importing control/; it syncs the skills itself.

const sup = vi.hoisted(() => ({
  find: vi.fn(async (_jobId: string): Promise<unknown> => null),
  dispatch: vi.fn(async (_opts: Record<string, unknown>, call: DispatchCall) => {
    call.created?.('job-new');
    return { jobId: 'job-new', sessionId: 'sess-new' };
  }),
}));
vi.mock('../SupervisorService', () => ({
  DispatchError: class extends Error {},
  supervisorService: sup,
}));

const tasks = new Map<string, Task>();
/** The folder of the project every task here is in, if it has one. */
const project = vi.hoisted(() => ({ path: null as string | null }));
/** The settings generation recorded for each task's job. */
const generations = vi.hoisted(() => new Map<string, number>());
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getTaskRemoteControl: () => null,
    getProject: () => (project.path ? { path: project.path } : undefined),
    getTask: (id: string) => tasks.get(id),
    getSpareTranscript: () => null,
    readTaskEnv: () => ({ env: {}, unreadable: [] }),
    isTaskShelved: () => false,
    setTaskSession: () => {},
    getPendingPromptSince: () => null,
    getPendingPrompt: () => null,
    getOwedCopy: () => null,
    sharesTranscriptDir: () => false,
    setTaskSettingsGeneration: (id: string, generation: number) => generations.set(id, generation),
    getTaskSettingsGeneration: (id: string) => generations.get(id) ?? 0,
    getTaskSessions: () => [],
    getTasksWithSessions: () =>
      [...tasks.values()].filter((t) => t.jobId).map((t) => ({ ...t, shelved: false })),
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
/** Settings → Claude's environment variables. */
const sessionEnv = vi.hoisted(() => ({ vars: {} as Record<string, string> }));
vi.mock('@main/services/claude/claudeEnv', () => ({
  buildClaudeEnv: () => ({}),
  buildSessionEnv: () => sessionEnv.vars,
  getDefaultEffort: () => null,
  setClaudeEnvVars: () => {},
  setSyncShellEnv: () => {},
  setDefaultEffort: () => {},
}));
const settingsWrites = vi.hoisted(() => [] as unknown[]);
vi.mock('../taskSettings', () => {
  const taskSettingsPath = (id: string) => `/u/task-settings/${id}.json`;
  return {
    settingsGeneration: (asConversation: boolean) => (asConversation ? -1 : 1),
    isCurrentGeneration: (generation: number, asConversation: boolean) =>
      (asConversation ? -generation : generation) >= 1,
    taskSettingsPath,
    writeTaskSettings: (id: string, settings: unknown) => {
      settingsWrites.push(settings);
      return taskSettingsPath(id);
    },
  };
});
vi.mock('@main/services/claude/claudePaths', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isWorkspaceTrusted: async () => true,
}));
vi.mock('node-pty', () => ({ spawn: vi.fn() }));
const syncTaskSkills = vi.hoisted(() => vi.fn((..._args: unknown[]) => {}));
vi.mock('../taskSkills', () => ({ syncTaskSkills }));
vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0-test', isPackaged: false, getPath: () => '/u/my data' },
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

emptyHomeFolder();

beforeEach(() => {
  tasks.clear();
  generations.clear();
  settingsWrites.length = 0;
  sessionEnv.vars = {};
  vi.clearAllMocks();
  seed();
});

describe('session access port', () => {
  it("start asks the port for the session's access", async () => {
    const service = load();
    const sessionAccess = vi.fn(() => access);
    service.connect({
      sessionAccess,
      taskListChanged: noListChanges,
      conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
    });
    await service.start('t1');
    expect(sessionAccess).toHaveBeenCalledWith({ id: 't1', dashAccess: true });
    expect(settingsWrites[0]).toMatchObject({
      env: expect.objectContaining({ DASH_CALLER: 'task:t1', DASH_TOKEN: 'tok' }),
      permissions: { allow: access.allow },
    });
  });

  it("start syncs the task's skills with its Dash access", async () => {
    const service = load();
    service.connect({
      sessionAccess: () => access,
      taskListChanged: noListChanges,
      conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
    });
    await service.start('t1');
    expect(syncTaskSkills).toHaveBeenCalledWith('/wt/fix-login', {
      dashAccess: true,
      scope: 'task',
      dashctl: '/u/control/bin/dashctl',
      dashVersion: '0.0.0-test',
    });
  });

  it("tags what the session starts with this Dash and the task, whatever the task's env and access say", async () => {
    sessionEnv.vars = { DASH_TASK: 'mine' };
    await load().start('t1');
    expect(settingsWrites[0]).toMatchObject({ env: { DASH_TASK: taskTag('/u/my data', 't1') } });
  });

  it('start without a port starts with no Dash access', async () => {
    const service = load();
    expect(await service.start('t1')).toMatchObject({ jobId: 'job-new' });
    expect(settingsWrites[0]).not.toHaveProperty('permissions');
    expect(settingsWrites[0]).not.toMatchObject({ env: { DASH_TOKEN: expect.anything() } });
  });

  it('start without a port still syncs the skills, with Dash access off', async () => {
    // The feedback skill is always written, and a stale dash skill removed.
    const service = load();
    await service.start('t1');
    expect(syncTaskSkills).toHaveBeenCalledWith('/wt/fix-login', {
      dashAccess: false,
      scope: 'task',
      dashctl: null,
      dashVersion: '0.0.0-test',
    });
  });
});

describe('what a conversation needs before its settings are written', () => {
  const connected = () => {
    const service = load();
    const calls: string[] = [];
    service.connect({
      sessionAccess: () => null,
      taskListChanged: noListChanges,
      conversation: {
        prepare: async ({ id }) => void calls.push(`prepare ${id}`),
        env: ({ id }) => (calls.push(`env ${id}`), {}),
        context: '',
        run: async () => {},
      },
    });
    return { service, calls };
  };

  it('is readied by a start itself, with the setting turned on after launch too', async () => {
    const { service, calls } = connected();
    await service.start('t1');
    expect(calls).toEqual([]);
    service.setConversations(true);
    tasks.get('t1')!.jobId = null;
    await service.start('t1');
    expect(calls).toEqual(['prepare default', 'env default']);
  });

  it('is readied ahead only for tasks with a session that show as one, by the setting or their own choice', async () => {
    const { service, calls } = connected();
    const task = tasks.get('t1')!;
    task.jobId = 'job-1';
    await service.prepareConversations();
    expect(calls).toEqual([]);
    task.showConversation = true;
    await service.prepareConversations();
    expect(calls).toEqual(['prepare default']);
    task.showConversation = null;
    service.setConversations(true);
    await service.prepareConversations();
    expect(calls).toHaveLength(2);
  });
});

describe('the hooks on its Bash commands', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  afterEach(() => Object.defineProperty(process, 'platform', platform));

  /** The commands of the settings file's SessionStart hooks, as a start on `name` writes them. */
  const startHooks = async (name: NodeJS.Platform, dashAccess: boolean) => {
    Object.defineProperty(process, 'platform', { ...platform, value: name });
    const service = load();
    service.connect({
      sessionAccess: () => (dashAccess ? access : null),
      taskListChanged: noListChanges,
      conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
    });
    await service.start('t1');
    const { hooks } = settingsWrites[0] as {
      hooks?: { SessionStart?: { hooks: { command: string }[] }[] };
    };
    return (hooks?.SessionStart ?? []).flatMap((entry) => entry.hooks.map((h) => h.command));
  };
  const budget = expect.stringContaining(path.normalize('/u/my data/session-env/cpu-budget.sh'));

  const priority = expect.stringContaining(
    path.normalize('/u/my data/session-env/command-priority.sh'),
  );

  it.each([
    ['darwin', [priority]],
    ['linux', []],
  ] as const)("are in every task's settings on %s", async (name, first) => {
    expect(await startHooks(name, true)).toEqual([...first, 'export PATH', budget]);
    settingsWrites.length = 0;
    expect(await startHooks(name, false)).toEqual([...first, budget]);
  });

  it('are left out on Windows', async () => {
    expect(await startHooks('win32', true)).toEqual(['export PATH']);
    settingsWrites.length = 0;
    expect(await startHooks('win32', false)).toEqual([]);
  });
});

describe("the project's compact window", () => {
  afterEach(async () => {
    if (project.path) await removeDir(project.path);
    project.path = null;
  });

  it("is read into the task's settings at each start, and left out while unset", async () => {
    project.path = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-compact-'));
    fs.mkdirSync(path.join(project.path, '.dash'));
    const own = path.join(project.path, '.dash', 'config.local.json');
    const service = load();
    await service.start('t1');
    expect(settingsWrites.at(-1)).not.toHaveProperty('autoCompactWindow');
    fs.writeFileSync(own, JSON.stringify({ session: { autoCompactWindow: 600_000 } }));
    await service.start('t1');
    expect(settingsWrites.at(-1)).toMatchObject({ autoCompactWindow: 600_000 });
  });

  it("wins over Dash's own CLAUDE_CODE_AUTO_COMPACT_WINDOW, which holds while it is unset", async () => {
    const variable = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW';
    sessionEnv.vars = { [variable]: '500000', MY_VAR: 'x' };
    project.path = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-compact-'));
    fs.mkdirSync(path.join(project.path, '.dash'));
    const own = path.join(project.path, '.dash', 'config.local.json');
    const service = load();
    await service.start('t1');
    expect(settingsWrites.at(-1)).toMatchObject({ env: { [variable]: '500000' } });
    fs.writeFileSync(own, JSON.stringify({ session: { autoCompactWindow: 600_000 } }));
    await service.start('t1');
    expect(settingsWrites.at(-1)).toMatchObject({
      autoCompactWindow: 600_000,
      env: { [variable]: '', MY_VAR: 'x' },
    });
  });
});

describe("the orchestrator's session", () => {
  beforeEach(() => {
    tasks.set(ORCHESTRATOR_TASK_ID, {
      ...tasks.get('t1')!,
      id: ORCHESTRATOR_TASK_ID,
      projectId: ORCHESTRATOR_PROJECT_ID,
      name: 'Orchestrator',
      path: '/u/orchestrator',
    });
  });

  it('dispatches with its own appended system prompt and the skill that sees every project', async () => {
    const service = load();
    service.connect({
      sessionAccess: () => access,
      taskListChanged: noListChanges,
      conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
    });
    await service.start(ORCHESTRATOR_TASK_ID);
    expect(sup.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/u/orchestrator',
        appendSystemPrompt: DEFAULT_ORCHESTRATOR_PROMPT,
      }),
      expect.anything(),
    );
    expect(syncTaskSkills).toHaveBeenCalledWith(
      '/u/orchestrator',
      expect.objectContaining({ scope: 'orchestrator' }),
    );
  });

  it('leaves an ordinary task with no project prompt without one', async () => {
    const service = load();
    await service.start('t1');
    expect(sup.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ appendSystemPrompt: undefined }),
      expect.anything(),
    );
  });
});

describe("the orchestrator's invocation, as Settings shows it", () => {
  const orchestrator = {
    id: ORCHESTRATOR_TASK_ID,
    projectId: ORCHESTRATOR_PROJECT_ID,
    name: 'Orchestrator',
    path: '/u/orchestrator',
    permissionMode: 'default',
    model: 'default',
    jobId: null,
    sessionId: null,
    extraArgs: null,
    addDirs: [],
    effort: null,
    agent: null,
    env: {},
    dashAccess: true,
    denyInsteadOfPrompting: false,
  } as unknown as Task;
  const set = (over: Partial<Task>) =>
    tasks.set(ORCHESTRATOR_TASK_ID, { ...orchestrator, ...over } as Task);
  /** What the start dispatched, as the CLI gets it. */
  const dispatched = () => [
    '/usr/local/bin/claude',
    ...buildDispatchArgs(sup.dispatch.mock.calls[0]![0] as never),
  ];

  beforeEach(() => set({}));

  it('by default is the command Dash has always run for it, and what its start runs', async () => {
    const service = load();
    expect(await service.invocation(ORCHESTRATOR_TASK_ID)).toEqual([
      '/usr/local/bin/claude',
      '--bg',
      '--name',
      'Orchestrator',
      '--permission-mode',
      'default',
      '--append-system-prompt',
      DEFAULT_ORCHESTRATOR_PROMPT,
      '--settings',
      '/u/task-settings/dash-orchestrator.json',
    ]);
    await service.start(ORCHESTRATOR_TASK_ID);
    expect(await service.invocation(ORCHESTRATOR_TASK_ID)).toEqual(dispatched());
  });

  it('takes each setting: model, Yolo, extra arguments and the role prompt', async () => {
    const service = load();
    set({
      model: 'opus',
      permissionMode: 'bypassPermissions',
      extraArgs: "--chrome --mcp-config 'a b.json'",
    });
    service.setOrchestratorPrompt('Be brief.');
    const argv = await service.invocation(ORCHESTRATOR_TASK_ID);
    expect(argv).toEqual([
      '/usr/local/bin/claude',
      '--bg',
      '--name',
      'Orchestrator',
      '--dangerously-skip-permissions',
      '--model',
      'opus',
      '--append-system-prompt',
      'Be brief.',
      '--settings',
      '/u/task-settings/dash-orchestrator.json',
      '--chrome',
      '--mcp-config',
      'a b.json',
    ]);
    await service.start(ORCHESTRATOR_TASK_ID);
    expect(argv).toEqual(dispatched());
  });

  it("passes no role prompt once the person clears it, and goes back to Dash's on reset", async () => {
    const service = load();
    service.setOrchestratorPrompt('');
    expect(await service.invocation(ORCHESTRATOR_TASK_ID)).not.toContain('--append-system-prompt');
    service.setOrchestratorPrompt(null);
    expect(await service.invocation(ORCHESTRATOR_TASK_ID)).toContain(DEFAULT_ORCHESTRATOR_PROMPT);
  });

  it('shows drafts in place of what is saved, without saving them', async () => {
    const service = load();
    const argv = await service.invocation(ORCHESTRATOR_TASK_ID, {
      extraArgs: '--chrome',
      appendSystemPrompt: 'Draft.',
    });
    expect(argv.slice(-5)).toEqual([
      '--append-system-prompt',
      'Draft.',
      '--settings',
      '/u/task-settings/dash-orchestrator.json',
      '--chrome',
    ]);
    expect(await service.invocation(ORCHESTRATOR_TASK_ID)).toContain(DEFAULT_ORCHESTRATOR_PROMPT);
  });

  it.each([
    ['a trailing newline', 'Be brief.\n', 'Be brief.'],
    ['whitespace only', ' \n\t ', undefined],
  ])('reads a drafted role prompt with %s as its start would', async (_, text, passed) => {
    const service = load();
    const drafted = await service.invocation(ORCHESTRATOR_TASK_ID, { appendSystemPrompt: text });
    const flag = drafted.indexOf('--append-system-prompt');
    expect(flag === -1 ? undefined : drafted[flag + 1]).toBe(passed);
    service.setOrchestratorPrompt(text);
    await service.start(ORCHESTRATOR_TASK_ID);
    expect(drafted).toEqual(dispatched());
  });

  it('refuses extra arguments that would override what Dash owns, naming them', async () => {
    const service = load();
    for (const owned of ['--bg', '--name Other', '--settings x.json', '--permission-mode plan']) {
      await expect(service.invocation(ORCHESTRATOR_TASK_ID, { extraArgs: owned })).rejects.toThrow(
        `Extra arguments: ${owned.split(' ')[0]} `,
      );
    }
  });

  it("refuses a task Dash doesn't have", async () => {
    await expect(load().invocation('nope')).rejects.toThrow('No Dash task nope');
  });
});
