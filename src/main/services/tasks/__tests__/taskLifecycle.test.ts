import type { LeftBehind } from '@shared/systemHealth';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { CreateTaskInput, LinkedItem, Project, Task } from '@shared/types';
import { ExpectedError, isExpected, setFaultSink } from '@shared/caught';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

// In-memory stand-in for the SQLite-backed databaseService.
const db: {
  projects: Project[];
  tasks: Task[];
  contextPrompts: Record<string, string>;
  forkedFrom: Record<string, string>;
  remoteControl: Record<string, string>;
} = {
  forkedFrom: {},
  remoteControl: {},
  projects: [],
  tasks: [],
  contextPrompts: {},
};
const fail = { saveTask: false, contextPrompt: false };
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getListedProjects: () => db.projects,
    getProject: (id: string) => db.projects.find((p) => p.id === id),
    getTask: (id: string) => db.tasks.find((t) => t.id === id),
    getTasks: (projectId: string) => db.tasks.filter((t) => t.projectId === projectId),
    deleteProject: (id: string) => {
      db.projects = db.projects.filter((p) => p.id !== id);
    },
    saveTask: (data: Partial<Task> & { projectId: string; name: string }) => {
      if (fail.saveTask) throw new Error('disk full');
      const t = {
        jobId: null,
        sessionId: null,
        archivedAt: null,
        ...data,
        id: data.id ?? `t${db.tasks.length + 1}`,
      } as Task;
      db.tasks.push(t);
      return t;
    },
    setForkedFrom: (id: string, from: { sessionId: string }) =>
      (db.forkedFrom[id] = from.sessionId),
    setTaskContextPrompt: (id: string, prompt: string) => {
      if (fail.contextPrompt) throw new Error('disk full');
      db.contextPrompts[id] = prompt;
    },
    getTaskRemoteControl: (id: string) => db.remoteControl[id] ?? null,
    setTaskRemoteControl: (id: string, choice: string) => {
      db.remoteControl[id] = choice;
    },
    getPendingPrompt: (id: string) => initialPrompts[id] ?? null,
    deleteTask: (id: string) => {
      db.tasks = db.tasks.filter((t) => t.id !== id);
    },
    archiveTask: (id: string) => {
      db.tasks.find((t) => t.id === id)!.archivedAt = 'now';
    },
    restoreTask: (id: string) => {
      db.tasks.find((t) => t.id === id)!.archivedAt = null;
    },
    updateTask: (id: string, patch: Partial<Task>) => {
      Object.assign(db.tasks.find((t) => t.id === id)!, patch);
    },
    findFolderOccupant: (projectId: string, path: string, branch: string) =>
      db.tasks.find(
        (t) =>
          t.projectId === projectId &&
          t.path === path &&
          !t.useWorktree &&
          t.archivedAt == null &&
          (!!t.branch || !!branch),
      ) ?? null,
  },
}));

const worktree = vi.hoisted(() => ({
  createWorktree: vi.fn(async (_p: string, name: string) => ({
    branch: `${name}-new`,
    path: `/wt/${name}-new`,
  })),
  createWorktreeFromExistingBranch: vi.fn(async (_p: string, name: string, branch: string) => ({
    branch,
    path: `/wt/${name}`,
  })),
  removeWorktree: vi.fn(async () => {}),
  publishBranch: vi.fn(),
}));
vi.mock('@main/services/worktree/WorktreeService', () => ({ worktreeService: worktree }));

/** Where the main task's transcript is. */
const transcript = vi.hoisted(() => ({ path: '/nonexistent/main-session.jsonl' }));
vi.mock('@main/services/claude/taskTranscripts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sessionTranscriptPath: () => transcript.path,
  sessionConversation: () => (fs.existsSync(transcript.path) ? 'yes' : 'no'),
}));

const initialPrompts: Record<string, string> = {};
const startTaskSession = vi.fn(
  async (_id: string): Promise<{ jobId: string } | { needsTrust: string }> => ({ jobId: 'j1' }),
);
const stopTaskSession = vi.fn(async (_id: string, _reason: string) => {});
const removeTaskSession = vi.fn(async (_id: string) => {});
/** The queue's turn comes, the pane closes, then the session is stopped. */
const inQueue = async (whileRunning: () => Promise<void>, end: () => Promise<void>) => {
  await whileRunning();
  await whileRunning();
  await end();
};
const ptysForTask = vi.hoisted(() => ({ list: [] as string[], killed: [] as string[] }));
vi.mock('@main/services/session/PtyRegistry', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ptyRegistry: {
    // Kind by id shape: `shell:<id>…`, `service:<id>:…`, the bare task id is the agent.
    listForTask: (_taskId: string, opts?: { kinds?: string[] }) =>
      ptysForTask.list.filter((id) => opts?.kinds?.some((k) => id.startsWith(`${k}:`))),
    kill: async (id: string) => {
      ptysForTask.killed.push(id);
    },
    onRemoved: () => {},
  },
}));
vi.mock('@main/services/session/TaskSessionService', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  taskSessionService: {
    setInitialPrompt: (taskId: string, prompt: string) => {
      initialPrompts[taskId] = prompt;
    },
    start: (id: string) => startTaskSession(id),
    stop: (id: string, reason: string, whileRunning: () => Promise<void>) =>
      inQueue(whileRunning, () => stopTaskSession(id, reason)),
    remove: async <T>(
      id: string,
      steps: {
        whileRunning: () => Promise<void>;
        wouldNotStop: (err: unknown) => void;
        discard: () => Promise<T>;
      },
    ): Promise<T> => {
      await inQueue(steps.whileRunning, () => removeTaskSession(id)).catch(steps.wouldNotStop);
      return steps.discard();
    },
  },
}));

/** What a task's session has running, and what was asked to end once it stopped. */
const health = vi.hoisted(() => ({
  sessionProcesses: vi.fn(
    async (_taskId: string, _before: object | null): Promise<object> => ({
      processes: [],
      apart: [],
    }),
  ),
  endSurvivors: vi.fn(async (_started: object): Promise<LeftBehind | null> => null),
  stillRunningOf: vi.fn(async (_started: object) => [{ pid: 7, command: 'vite' }]),
}));
vi.mock('@main/services/health/SystemHealthService', () => ({ systemHealthService: health }));
const toasts = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/toast', () => ({ toastRenderer: toasts }));

let workspaceConfig: { taskDefaults?: { dashAccess?: boolean } } | null = null;
vi.mock('@main/services/projects/workspaceConfig', () => ({
  loadWorkspaceConfig: () => workspaceConfig,
}));

vi.mock('@main/services/ports/taskPorts', () => ({ setupTaskPorts: vi.fn() }));
// The real ports.json watcher, over a registry of the folder watches it holds open.
const folderWatches = vi.hoisted(() => ({ open: [] as string[] }));
vi.mock('@main/utils/watchFolder', () => ({
  watchFolder: (dir: string) => {
    folderWatches.open.push(dir);
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      folderWatches.open.splice(folderWatches.open.indexOf(dir), 1);
    };
  },
}));
const captured: Array<[string, unknown]> = [];
vi.mock('@main/services/telemetry/TelemetryService', () => ({
  telemetryService: {
    capture: (event: string, props?: unknown) => captured.push([event, props]),
  },
}));
const git = vi.hoisted(() => ({
  checkoutBranch: vi.fn(async () => {}),
  updateBranchToRemote: vi.fn(async () => {}),
}));
vi.mock('@main/services/git/gitBranches', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...git,
}));
const liveness = vi.hoisted(() => ({ forgetTask: vi.fn() }));
vi.mock('@main/services/ports/PortLivenessService', () => ({ portLivenessService: liveness }));
const githubComments: Array<[number, string, boolean]> = [];
vi.mock('@main/services/forge/githubCli', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postGithubBranchComment: async (_cwd: string, num: number, branch: string, created: boolean) => {
    githubComments.push([num, branch, created]);
  },
}));
vi.mock('@main/services/forge/adoApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postAdoBranchComment: vi.fn(async () => {}),
}));
const removeAdoConfig = vi.fn((_projectId: string) => {});
vi.mock('@main/services/forge/ConnectionConfigService', () => ({
  connectionConfigService: {
    getAdoAccess: () => null,
    removeAdoConfig: (projectId: string) => removeAdoConfig(projectId),
  },
}));
vi.mock('@main/services/session/ptyShellConfig', () => ({ removeShellHistory: vi.fn() }));
vi.mock('@main/services/session/keptScratch', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  removeKeptScratch: vi.fn(),
}));
const removeTaskSettings = vi.fn((_id: string) => {});
vi.mock('@main/services/session/taskSettings', () => ({
  removeTaskSettings: (id: string) => removeTaskSettings(id),
}));

import {
  archiveProject,
  archiveTask,
  createTask,
  deleteProject,
  deleteTask,
  restoreTask,
  updateTask,
} from '../taskLifecycle';
import { setTaskLifecyclePort } from '../taskLifecyclePort';
import { taskEvents } from '../taskEvents';
import { FolderKeptError, type FolderKept } from '@main/services/worktree';
import { FolderOccupiedError } from '@main/db';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import { portsConfigWatcher } from '@main/services/ports';
import { scratchpadWatcher } from '@main/services/claude';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// As main.ts wires it; the lifecycle tests below swap in spies.
setTaskLifecyclePort({
  disposeLanguageServers: async () => {},
  cancelWizards: async () => {},
  forgetConversation: () => {},
});

const UI = { startSession: false, source: 'ui' } as const;

function newBranchInput(over: Partial<CreateTaskInput> = {}): CreateTaskInput {
  return {
    kind: 'worktree-new-branch',
    projectId: 'p1',
    name: 'fix-login',
    baseRef: 'origin/main',
    pushRemote: false,
    permissionMode: 'default',
    model: 'default',
    ...over,
  } as CreateTaskInput;
}

beforeEach(() => {
  db.projects = [{ id: 'p1', name: 'app', path: '/repo/app' } as Project];
  db.tasks = [];
  db.contextPrompts = {};
  db.remoteControl = {};
  fail.saveTask = false;
  fail.contextPrompt = false;
  captured.length = 0;
  githubComments.length = 0;
  for (const k of Object.keys(initialPrompts)) delete initialPrompts[k];
  workspaceConfig = null;
  vi.clearAllMocks();
  ptysForTask.list = [];
  ptysForTask.killed = [];
  startTaskSession.mockResolvedValue({ jobId: 'j1' });
});

describe('createTask', () => {
  it('creates a new-branch worktree', async () => {
    const { task, session } = await createTask(newBranchInput(), UI);
    expect(worktree.createWorktree).toHaveBeenCalledOnce();
    expect(task.path).toBe('/wt/fix-login-new');
    expect(task.useWorktree).toBe(true);
    expect(session).toBe('deferred');
  });

  it('marks only a new branch as created by Dash', async () => {
    const fresh = await createTask(newBranchInput(), UI);
    expect(fresh.task.branchCreatedByDash).toBe(true);

    const existing = await createTask(
      {
        kind: 'worktree-existing',
        projectId: 'p1',
        name: 'review',
        branch: 'feature/x',
        permissionMode: 'default',
        model: 'default',
      },
      UI,
    );
    expect(existing.task.branchCreatedByDash).toBe(false);
    expect(existing.task.branch).toBe('feature/x');

    const inPlace = await createTask(
      {
        kind: 'in-place-no-git',
        projectId: 'p1',
        name: 'plain',
        permissionMode: 'default',
        model: 'default',
      },
      UI,
    );
    expect(inPlace.task.branchCreatedByDash).toBe(false);
    expect(inPlace.task.useWorktree).toBe(false);
    expect(inPlace.task.path).toBe('/repo/app');
  });

  it('stores that Remote Control is asked for before the first start, and nothing when it is not', async () => {
    const api = { startSession: true, source: 'api' } as const;
    const atStart: (string | undefined)[] = [];
    startTaskSession.mockImplementation(async (id) => {
      atStart.push(db.remoteControl[id]);
      return { jobId: 'j1' };
    });
    await createTask(newBranchInput({ remoteControl: true }), api);
    await createTask(newBranchInput(), api);
    expect(atStart).toEqual(['on', undefined]);
  });

  it('resolves dashAccess: explicit, then the project default, then false', async () => {
    workspaceConfig = { taskDefaults: { dashAccess: true } };
    expect((await createTask(newBranchInput({ dashAccess: false }), UI)).task.dashAccess).toBe(
      false,
    );
    expect((await createTask(newBranchInput(), UI)).task.dashAccess).toBe(true);
    workspaceConfig = null;
    expect((await createTask(newBranchInput(), UI)).task.dashAccess).toBe(false);
    workspaceConfig = { taskDefaults: { dashAccess: false } };
    expect((await createTask(newBranchInput({ dashAccess: true }), UI)).task.dashAccess).toBe(true);
  });

  describe('what a new task goes under', () => {
    const byTask = async (createdByTaskId: string | null, projectId = 'p1') =>
      (
        await createTask(newBranchInput({ projectId }), {
          startSession: false,
          source: 'api',
          createdByTaskId,
        })
      ).task;
    const had = (id: string, over: Partial<Task> = {}) =>
      db.tasks.push({
        id,
        projectId: 'p1',
        name: id,
        parentTaskId: null,
        archivedAt: null,
        ...over,
      } as Task);

    it("puts a task's own new task under it, and a person's or an outside agent's at the top level", async () => {
      had('main');
      expect(await byTask('main')).toMatchObject({
        parentTaskId: 'main',
        createdByTaskId: 'main',
      });
      expect(await byTask(null)).toMatchObject({ parentTaskId: null, createdByTaskId: null });
      expect((await createTask(newBranchInput(), UI)).task.parentTaskId).toBeNull();
    });

    it('puts it beside a creator that is under a main task, and keeps who created it', async () => {
      had('main');
      had('under', { parentTaskId: 'main' });
      expect(await byTask('under')).toMatchObject({
        parentTaskId: 'main',
        createdByTaskId: 'under',
      });
    });

    it('puts it under a creator whose own main task is archived', async () => {
      had('main', { archivedAt: '2026-01-01' });
      had('under', { parentTaskId: 'main' });
      expect((await byTask('under')).parentTaskId).toBe('under');
    });

    it('puts it under the main task it is asked to, over the creator; a refused one leaves no worktree', async () => {
      had('main');
      had('under', { parentTaskId: 'main' });
      const asked = await createTask(newBranchInput({ parentTaskId: 'main' }), {
        startSession: false,
        source: 'api',
        createdByTaskId: ORCHESTRATOR_TASK_ID,
      });
      expect(asked.task.parentTaskId).toBe('main');
      worktree.createWorktree.mockClear();
      await expect(createTask(newBranchInput({ parentTaskId: 'under' }), UI)).rejects.toMatchObject(
        { code: 'VALIDATION' },
      );
      expect(worktree.createWorktree).not.toHaveBeenCalled();
    });

    it("starts with a copy of the main task's conversation, and is refused before its worktree when there is none", async () => {
      had('main');
      const input = newBranchInput({ parentTaskId: 'main', copyConversation: true });
      await expect(createTask(input, UI)).rejects.toThrow(/no conversation to copy yet/);
      expect(worktree.createWorktree).not.toHaveBeenCalled();

      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-copy-'));
      transcript.path = path.join(dir, 'main-session.jsonl');
      fs.writeFileSync(transcript.path, '{}\n');
      try {
        const { task } = await createTask(input, UI);
        expect(db.forkedFrom).toEqual({ [task.id]: 'main-session' });
      } finally {
        await removeDir(dir);
      }
    });

    it("puts the orchestrator's at the top level: its task is in no project a task can be in", async () => {
      had(ORCHESTRATOR_TASK_ID, { projectId: ORCHESTRATOR_PROJECT_ID });
      expect(await byTask(ORCHESTRATOR_TASK_ID)).toMatchObject({
        parentTaskId: null,
        createdByTaskId: ORCHESTRATOR_TASK_ID,
      });
    });

    it('is refused, its worktree undone, when the main task goes under another while git builds that', async () => {
      had('main');
      had('other');
      worktree.removeWorktree.mockClear();
      worktree.createWorktree.mockImplementationOnce(async (_path: string, name: string) => {
        updateTask('main', { parentTaskId: 'other' });
        return { path: `/wt/${name}`, branch: `${name}-abc` };
      });
      await expect(createTask(newBranchInput({ parentTaskId: 'main' }), UI)).rejects.toThrow(
        /itself under "other"/,
      );
      expect(db.tasks.map((t) => t.id)).toEqual(['main', 'other']);
      expect(worktree.removeWorktree).toHaveBeenCalledOnce();
    });
  });

  it('joins the context prompt and linked items into the first prompt', async () => {
    const { task } = await createTask(
      newBranchInput({
        contextPrompt: '  Use pnpm.  ',
        linkedItems: [
          { provider: 'github', id: 42, title: 'Login breaks', url: 'https://x/42', labels: [] },
        ],
      } as Partial<CreateTaskInput>),
      UI,
    );
    const prompt = initialPrompts[task.id]!;
    expect(prompt.startsWith('Use pnpm.\n\n')).toBe(true);
    expect(prompt).toContain('#42');
    expect(db.contextPrompts[task.id]).toBe(prompt);
    // Fire-and-forget branch comment on the linked issue.
    await vi.waitFor(() => expect(githubComments).toEqual([[42, task.branch, true]]));
  });

  it('comments an existing branch on a linked issue, worded as existing, instead of linking it (#222)', async () => {
    const { task } = await createTask(
      {
        kind: 'worktree-existing',
        projectId: 'p1',
        name: 'review',
        branch: 'feature/x',
        permissionMode: 'default',
        model: 'default',
        linkedItems: [{ provider: 'github', id: 7, title: 'Bug', url: 'https://x/7', labels: [] }],
      } as CreateTaskInput,
      UI,
    );
    // No issue numbers reach the worktree: linking there would push the branch.
    expect(worktree.createWorktreeFromExistingBranch).toHaveBeenCalledWith(
      '/repo/app',
      'review',
      'feature/x',
      { projectId: 'p1' },
    );
    await vi.waitFor(() => expect(githubComments).toEqual([[7, task.branch, false]]));
  });

  it('submits a one-shot initialPrompt first but persists only the context', async () => {
    const { task } = await createTask(
      newBranchInput({ contextPrompt: 'Use pnpm.', initialPrompt: 'Write the README.' }),
      UI,
    );
    expect(initialPrompts[task.id]).toBe('Use pnpm.\n\nWrite the README.');
    expect(db.contextPrompts[task.id]).toBe('Use pnpm.');
    expect(task.contextPrompt).toBe('Use pnpm.');

    const bare = await createTask(newBranchInput({ initialPrompt: 'Go.' }), UI);
    expect(initialPrompts[bare.task.id]).toBe('Go.');
    expect(db.contextPrompts[bare.task.id]).toBeUndefined();
    expect(bare.task.contextPrompt).toBeNull();
  });

  it('refuses an in-place task in an occupied project folder before any checkout', async () => {
    db.tasks.push({
      id: 'busy',
      projectId: 'p1',
      name: 'Busy',
      path: '/repo/app',
      useWorktree: false,
      archivedAt: null,
    } as Task);
    const refused = createTask(
      {
        kind: 'in-place-checkout',
        projectId: 'p1',
        name: 'other',
        branch: 'feat',
        updateFromRemote: true,
        permissionMode: 'default',
        model: 'default',
      },
      UI,
    );
    await expect(refused).rejects.toThrow(FolderOccupiedError);
    await expect(refused).rejects.toThrow(/"Busy"/); // the dialog's toast
    expect(git.updateBranchToRemote).not.toHaveBeenCalled();
    expect(git.checkoutBranch).not.toHaveBeenCalled();
    expect(db.tasks).toHaveLength(1);
  });

  it('lets a plain folder take a second task beside an active one', async () => {
    db.tasks.push({
      id: 'first',
      projectId: 'p1',
      name: 'First',
      branch: '',
      path: '/repo/app',
      useWorktree: false,
      archivedAt: null,
    } as Task);
    const second = await createTask(
      {
        kind: 'in-place-no-git',
        projectId: 'p1',
        name: 'second',
        permissionMode: 'default',
        model: 'default',
      },
      UI,
    );
    expect(second.task.path).toBe('/repo/app');
    expect(db.tasks.filter((t) => t.path === '/repo/app')).toHaveLength(2);
  });

  it("sends an API task's context and prompt as they were given", async () => {
    const API = { startSession: false, source: 'api' } as const;
    const { task } = await createTask(
      newBranchInput({ contextPrompt: 'Use pnpm.', initialPrompt: 'Go.' }),
      API,
    );
    expect(initialPrompts[task.id]).toBe('Use pnpm.\n\nGo.');
    expect(db.contextPrompts[task.id]).toBe('Use pnpm.');

    const bare = await createTask(newBranchInput(), API);
    expect(initialPrompts[bare.task.id]).toBeUndefined();
  });

  it('sets no prompt when there is neither context nor linked items', async () => {
    const { task } = await createTask(newBranchInput(), UI);
    expect(initialPrompts[task.id]).toBeUndefined();
  });

  it('counts where the task came from, whether from an issue, and whether anyone watches it', async () => {
    await createTask(newBranchInput({ denyInsteadOfPrompting: true }), {
      startSession: false,
      source: 'api',
    });
    const issue = { provider: 'github', id: 7, title: 'x', url: 'x' } as LinkedItem;
    await createTask(newBranchInput({ linkedItems: [issue] }), UI);
    const kind = 'worktree-new-branch';
    expect(captured.filter(([event]) => event === 'task_created')).toEqual([
      [
        'task_created',
        {
          kind,
          source: 'api',
          from_issue: false,
          unattended: true,
          under_main: false,
          copied_conversation: false,
        },
      ],
      [
        'task_created',
        {
          kind,
          source: 'ui',
          from_issue: true,
          unattended: false,
          under_main: false,
          copied_conversation: false,
        },
      ],
    ]);
  });

  it('makes the task under the fixed id it is given', async () => {
    const { task } = await createTask(newBranchInput(), { ...UI, id: 'fixed-id' });
    expect(task.id).toBe('fixed-id');
    expect(db.tasks.map((t) => t.id)).toEqual(['fixed-id']);
  });

  it('emits task-changed for the project', async () => {
    const seen: string[] = [];
    const on = ({ projectId }: { projectId: string }) => seen.push(projectId);
    taskEvents.on('task-changed', on);
    try {
      await createTask(newBranchInput(), UI);
    } finally {
      taskEvents.off('task-changed', on);
    }
    expect(seen).toEqual(['p1']);
  });

  it('refuses launch options nobody may set as a validation error, before the worktree', async () => {
    await expect(
      createTask(newBranchInput({ extraArgs: '--settings x' }), UI),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expect.stringMatching(/^Extra arguments/),
    });
    expect(worktree.createWorktree).not.toHaveBeenCalled();
  });

  it('rejects an unknown project', async () => {
    await expect(createTask(newBranchInput({ projectId: 'nope' }), UI)).rejects.toThrow(/project/i);
  });

  it('starts the session when asked and maps the result', async () => {
    const api = { startSession: true, source: 'api' } as const;
    const started = await createTask(newBranchInput(), api);
    expect(startTaskSession).toHaveBeenCalledWith(started.task.id);
    expect(started.session).toBe('started');

    startTaskSession.mockResolvedValueOnce({ needsTrust: '/repo/app' });
    const untrusted = await createTask(newBranchInput(), api);
    expect(untrusted.session).toBe('needs-trust');
  });

  it.each([
    ['an answer', new ExpectedError('claude is not installed'), true],
    ['a fault', new TypeError('x is undefined'), false],
  ])('says the task exists when its start fails, and keeps %s one', async (_, cause, expected) => {
    startTaskSession.mockRejectedValueOnce(cause);
    const failed = await createTask(newBranchInput(), { startSession: true, source: 'api' }).catch(
      (err: unknown) => err,
    );
    expect(failed).toMatchObject({ message: expect.stringContaining('was created, but') });
    expect(isExpected(failed)).toBe(expected);
  });

  it.each([
    ['says its prompt is kept', 'Go.', false, true],
    ['says nothing of a prompt it had none of', undefined, false, false],
    ['says nothing of a prompt its job took', 'Go.', true, false],
  ])('a failed start %s', async (_what, initialPrompt, taken, told) => {
    startTaskSession.mockImplementationOnce(async (id) => {
      if (taken) delete initialPrompts[id];
      throw new ExpectedError('no');
    });
    const failed = await createTask(newBranchInput({ initialPrompt }), {
      startSession: true,
      source: 'api',
    }).catch((err: unknown) => err as Error);
    expect((failed as Error).message.includes("don't send it again")).toBe(told);
  });
});

describe('createTask rollback', () => {
  it('removes a new worktree and its local branch, never published, when the row cannot be saved', async () => {
    fail.saveTask = true;
    await expect(
      createTask(newBranchInput({ pushRemote: true } as Partial<CreateTaskInput>), UI),
    ).rejects.toThrow('disk full');
    expect(worktree.removeWorktree).toHaveBeenCalledWith(
      '/repo/app',
      '/wt/fix-login-new',
      'fix-login-new',
      { deleteWorktreeDir: true, deleteLocalBranch: true, deleteRemoteBranch: false },
    );
    expect(worktree.publishBranch).not.toHaveBeenCalled();
  });

  it('keeps an existing branch when removing its worktree', async () => {
    fail.saveTask = true;
    const input = {
      kind: 'worktree-existing',
      projectId: 'p1',
      name: 'review',
      branch: 'feature/x',
      permissionMode: 'default',
      model: 'default',
    } as CreateTaskInput;
    await expect(createTask(input, UI)).rejects.toThrow('disk full');
    expect(worktree.removeWorktree).toHaveBeenCalledWith('/repo/app', '/wt/review', 'feature/x', {
      deleteWorktreeDir: true,
      deleteLocalBranch: false,
      deleteRemoteBranch: false,
    });
  });

  it('deletes the saved row with its worktree when a later step fails, and announces nothing', async () => {
    fail.contextPrompt = true;
    const changed: string[] = [];
    const on = ({ projectId }: { projectId: string }) => changed.push(projectId);
    taskEvents.on('task-changed', on);
    try {
      await expect(createTask(newBranchInput({ contextPrompt: 'Use pnpm.' }), UI)).rejects.toThrow(
        'disk full',
      );
    } finally {
      taskEvents.off('task-changed', on);
    }
    expect(db.tasks).toEqual([]);
    expect(worktree.removeWorktree).toHaveBeenCalledWith(
      '/repo/app',
      '/wt/fix-login-new',
      'fix-login-new',
      { deleteWorktreeDir: true, deleteLocalBranch: true, deleteRemoteBranch: false },
    );
    expect(captured).toEqual([['worktree_created', undefined]]);
    expect(changed).toEqual([]);
  });
});

describe('createTask publishing', () => {
  it('publishes a new branch, with its linked issues, once the task exists', async () => {
    worktree.publishBranch.mockImplementationOnce(() => {
      expect(db.tasks).toHaveLength(1);
    });
    await createTask(
      newBranchInput({
        pushRemote: true,
        linkedItems: [{ provider: 'github', id: 7, title: 't', url: 'https://x/7', labels: [] }],
      } as Partial<CreateTaskInput>),
      UI,
    );
    expect(worktree.publishBranch).toHaveBeenCalledWith('/wt/fix-login-new', 'fix-login-new', [7]);
  });

  it('publishes nothing unless asked', async () => {
    await createTask(newBranchInput(), UI);
    expect(worktree.publishBranch).not.toHaveBeenCalled();
  });
});

describe('deleteTask', () => {
  function seedTask(over: Partial<Task> = {}): Task {
    const t = {
      id: 'del',
      projectId: 'p1',
      name: 'x',
      branch: 'x-abc',
      path: '/wt/x',
      useWorktree: true,
      branchCreatedByDash: false,
      archivedAt: null,
      jobId: null,
      sessionId: null,
      ...over,
    } as Task;
    db.tasks.push(t);
    return t;
  }

  it('never deletes a branch Dash did not create', async () => {
    seedTask({ branchCreatedByDash: false });
    await deleteTask('del', {
      deleteWorktreeDir: true,
      deleteLocalBranch: true,
      deleteRemoteBranch: true,
    });
    expect(worktree.removeWorktree).toHaveBeenCalledWith('/repo/app', '/wt/x', 'x-abc', {
      deleteWorktreeDir: true,
      deleteLocalBranch: false,
      deleteRemoteBranch: false,
    });
  });

  it.each([
    ['keeps', 'another task', { id: 'other' }, false],
    ['keeps', 'an archived one', { id: 'other', archivedAt: 'then' }, false],
    [
      'keeps',
      'one of another project on the repository',
      { id: 'other', projectId: 'same' },
      false,
    ],
    ['deletes', 'one of another repository', { id: 'other', projectId: 'apart' }, true],
  ])('%s a branch, here and on the remote, that %s has', async (_does, _whose, other, goes) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-shared-branch-'));
    try {
      for (const name of ['repo', 'apart']) {
        fs.mkdirSync(path.join(root, name, '.git'), { recursive: true });
        fs.writeFileSync(path.join(root, name, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      }
      fs.mkdirSync(path.join(root, 'repo', 'sub'));
      const project = db.projects.find((p) => p.id === 'p1')!;
      project.path = path.join(root, 'repo');
      db.projects.push(
        { ...project, id: 'same', path: path.join(root, 'repo', 'sub') },
        { ...project, id: 'apart', path: path.join(root, 'apart') },
      );
      seedTask({ branchCreatedByDash: true });
      seedTask(other);

      const all = { deleteWorktreeDir: true, deleteLocalBranch: true, deleteRemoteBranch: true };
      await deleteTask('del', all);

      expect(worktree.removeWorktree).toHaveBeenCalledWith(project.path, '/wt/x', 'x-abc', {
        deleteWorktreeDir: true,
        deleteLocalBranch: goes,
        deleteRemoteBranch: goes,
      });
    } finally {
      await removeDir(root);
    }
  });

  it('treats missing flags as false', async () => {
    seedTask({ branchCreatedByDash: true });
    await deleteTask('del', {});
    expect(worktree.removeWorktree).toHaveBeenCalledWith('/repo/app', '/wt/x', 'x-abc', {
      deleteWorktreeDir: false,
      deleteLocalBranch: false,
      deleteRemoteBranch: false,
    });
  });

  it('deletes a Dash-created branch when asked, then the row and session', async () => {
    seedTask({ branchCreatedByDash: true });
    const seen: string[] = [];
    const on = ({ projectId }: { projectId: string }) => seen.push(projectId);
    taskEvents.on('task-changed', on);
    try {
      await deleteTask('del', {
        deleteWorktreeDir: true,
        deleteLocalBranch: true,
        deleteRemoteBranch: false,
      });
    } finally {
      taskEvents.off('task-changed', on);
    }
    expect(worktree.removeWorktree).toHaveBeenCalledWith(
      '/repo/app',
      '/wt/x',
      'x-abc',
      expect.objectContaining({ deleteLocalBranch: true, deleteRemoteBranch: false }),
    );
    expect(removeTaskSession).toHaveBeenCalledWith('del');
    expect(removeTaskSettings).toHaveBeenCalledWith('del');
    expect(db.tasks).toEqual([]);
    expect(seen).toEqual(['p1']);
  });

  it('holds no ports.json watch on the worktree while removing it, even one a ports hold arms mid-delete', async () => {
    seedTask({ id: 'held', path: '/wt/held' });
    const onWorktree = () =>
      folderWatches.open.filter((dir) => dir.startsWith(path.normalize('/wt/held/')));
    portsConfigWatcher.watch('held', '/wt/held');
    expect(onWorktree()).toHaveLength(1);
    let openAtRemoval: string[] = [];
    worktree.removeWorktree.mockImplementationOnce(async () => {
      // A page holding the ports view arms the watch while the row is still there.
      portsConfigWatcher.watch('held', '/wt/held');
      openAtRemoval = onWorktree();
    });
    await deleteTask('held', { deleteWorktreeDir: true });
    expect(worktree.removeWorktree).toHaveBeenCalledOnce();
    expect(openAtRemoval).toEqual([]);
    expect(onWorktree()).toEqual([]);
  });

  it("forgets the task's scratchpad and closes its watch", async () => {
    seedTask();
    const scratch = path.resolve('/tmp/claude-1/-wt-x/s1/scratchpad');
    scratchpadWatcher.note('del', { session_id: 's1', scratchpad_dir: scratch });
    scratchpadWatcher.watch('del');
    expect(folderWatches.open).toContain(scratch);
    await deleteTask('del', {});
    expect(scratchpadWatcher.dirFor('del')).toBeNull();
    expect(folderWatches.open).not.toContain(scratch);
  });

  it("kills the task's shell and service terminals before removing the worktree", async () => {
    seedTask();
    ptysForTask.list = ['del', 'shell:del', 'shell:del:2', 'service:del:web'];
    worktree.removeWorktree.mockImplementationOnce(async () => {
      expect(ptysForTask.killed).toEqual(['shell:del', 'shell:del:2', 'service:del:web']);
    });
    await deleteTask('del', { deleteWorktreeDir: true });
    expect(worktree.removeWorktree).toHaveBeenCalledOnce();
    expect(ptysForTask.killed).toEqual(['shell:del', 'shell:del:2', 'service:del:web']);
    expect(liveness.forgetTask).toHaveBeenCalledWith('del');
  });

  it('removes the session before the worktree, so a start it waits for never runs in a folder being deleted', async () => {
    seedTask();
    const order: string[] = [];
    removeTaskSession.mockImplementationOnce(async () => void order.push('session'));
    worktree.removeWorktree.mockImplementationOnce(async () => void order.push('worktree'));
    await deleteTask('del', { deleteWorktreeDir: true });
    expect(order).toEqual(['session', 'worktree']);
  });

  const stuck = (over: Partial<FolderKept> = {}, cause?: unknown) =>
    new FolderKeptError(
      {
        path: path.join(os.tmpdir(), 'x-abc'),
        reason: 'Something still uses a.txt.',
        branch: null,
        ...over,
      },
      cause,
    );

  it('reports a folder the disk would not delete, and not one Dash refused to', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reported: string[] = [];
    setFaultSink((where) => reported.push(where));
    try {
      const denied = Object.assign(new Error('x'), { code: 'EPERM' });
      for (const cause of [undefined, denied]) {
        seedTask({ branchCreatedByDash: true });
        worktree.removeWorktree.mockRejectedValueOnce(stuck({}, cause));
        await deleteTask('del', { deleteWorktreeDir: true });
        expect(reported).toEqual(cause ? ['taskLifecycle.removeWorktree'] : []);
      }
    } finally {
      setFaultSink(null);
    }
  });

  it('still deletes a task whose folder stays, and tells the person and the caller', async () => {
    seedTask({ branchCreatedByDash: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = stuck({ branch: 'x-abc' });
    worktree.removeWorktree.mockRejectedValueOnce(error);

    const { folderKept } = await deleteTask('del', {
      deleteWorktreeDir: true,
      deleteLocalBranch: true,
    });

    expect(folderKept).toEqual(error.kept);
    expect(db.tasks).toEqual([]);
    expect(captured.map(([event]) => event)).not.toContain('worktree_removed');
    expect(toasts.mock.calls).toEqual([
      [
        {
          kind: 'warning',
          title: 'Folder and branch left on disk by x',
          description: 'x-abc and its branch: Something still uses a.txt.',
          whole: `${error.kept.path} and its branch x-abc: Something still uses a.txt.`,
          key: 'folder-kept:del',
          lasting: true,
        },
      ],
    ]);
  });

  it('says nothing of the branch when none stays, nor of a folder that was to stay', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    seedTask();
    worktree.removeWorktree.mockRejectedValueOnce(stuck());
    await deleteTask('del', { deleteWorktreeDir: true });
    expect(toasts.mock.calls.map(([t]) => t.title)).toEqual(['Folder left on disk by x']);

    toasts.mockClear();
    seedTask();
    worktree.removeWorktree.mockRejectedValueOnce(stuck());
    expect(await deleteTask('del', {})).toEqual({ left: null, folderKept: null });
    expect(toasts).not.toHaveBeenCalled();
  });

  it('leaves an in-place task directory alone', async () => {
    seedTask({ useWorktree: false, path: '/repo/app' });
    await deleteTask('del', { deleteWorktreeDir: true });
    expect(worktree.removeWorktree).not.toHaveBeenCalled();
    expect(db.tasks).toEqual([]);
  });
});

const STILL_RUNNING = {
  processes: [{ pid: 7, command: 'vite' }],
  reason: 'Dash could not end it.',
};

describe('deleteProject', () => {
  it('deletes every task the way deleteTask does (archived ones too), then the project', async () => {
    const seed = (id: string, over: Partial<Task> = {}) =>
      db.tasks.push({
        id,
        projectId: 'p1',
        name: id,
        branch: `${id}-b`,
        path: `/wt/${id}`,
        useWorktree: true,
        branchCreatedByDash: true,
        archivedAt: null,
        jobId: `job-${id}`,
        sessionId: null,
        ...over,
      } as Task);
    seed('a');
    seed('b', { archivedAt: 'then' });
    seed('c', { useWorktree: false, path: '/repo/app' });
    db.tasks.push({ id: 'elsewhere', projectId: 'p2' } as Task);

    await deleteProject('p1', { deleteWorktreeDir: true, deleteLocalBranch: true });

    expect(removeTaskSession.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c']);
    expect(worktree.removeWorktree).toHaveBeenCalledTimes(2);
    expect(worktree.removeWorktree).toHaveBeenCalledWith('/repo/app', '/wt/a', 'a-b', {
      deleteWorktreeDir: true,
      deleteLocalBranch: true,
      deleteRemoteBranch: false,
    });
    expect(db.tasks.map((t) => t.id)).toEqual(['elsewhere']);
    expect(db.projects.map((p) => p.id)).not.toContain('p1');
    // Its Azure DevOps connection (and PAT) goes with it.
    expect(removeAdoConfig).toHaveBeenCalledWith('p1');
  });

  it('says once what its tasks may have left running, in one toast', async () => {
    for (const id of ['a', 'b', 'c']) {
      db.tasks.push({ id, name: id.toUpperCase(), projectId: 'p1', archivedAt: null } as Task);
    }
    health.endSurvivors
      .mockResolvedValueOnce(STILL_RUNNING)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(STILL_RUNNING);
    toasts.mockClear();
    await deleteProject('p1', {});
    expect(toasts.mock.calls).toEqual([
      [
        expect.objectContaining({
          title: 'app may have left something running',
          description:
            'A: vite (pid 7), C: vite (pid 7). A: Dash could not end it. C: Dash could not end it.',
          whole: 'A: vite (pid 7). Dash could not end it. C: vite (pid 7). Dash could not end it.',
          key: 'left-running:p1',
        }),
      ],
    ]);
  });

  it('says once which folders its tasks left on disk, and why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const id of ['a', 'b', 'c']) {
      db.tasks.push({
        id,
        name: id,
        projectId: 'p1',
        path: `/wt/${id}`,
        useWorktree: true,
      } as Task);
    }
    for (const [name, reason, branch] of [
      ['a', 'Something still uses x.txt.', 'feat/a'],
      ['b', "Dash isn't allowed to delete y.txt.", null],
    ] as const) {
      worktree.removeWorktree.mockRejectedValueOnce(
        new FolderKeptError({ path: `/wt/${name}`, reason, branch }),
      );
    }

    await deleteProject('p1', { deleteWorktreeDir: true });

    expect(toasts.mock.calls).toEqual([
      [
        expect.objectContaining({
          title: 'Folders and branches left on disk by 2 tasks',
          description:
            "a and its branch feat/a: Something still uses x.txt.\nb: Dash isn't allowed to delete y.txt.",
          key: 'folder-kept:p1',
        }),
      ],
    ]);
  });

  it('says so of the tasks it deleted before one failed', async () => {
    for (const id of ['a', 'b']) {
      db.tasks.push({ id, name: id, projectId: 'p1', archivedAt: null } as Task);
    }
    health.endSurvivors.mockResolvedValueOnce(STILL_RUNNING);
    toasts.mockClear();
    let deleted = 0;
    const failSecond = () => {
      if (++deleted === 2) throw new Error('a bug');
    };
    taskEvents.on('task-changed', failSecond);
    try {
      await expect(deleteProject('p1', {})).rejects.toThrow('a bug');
    } finally {
      taskEvents.off('task-changed', failSecond);
    }
    expect(toasts.mock.calls.map(([t]) => t.description)).toEqual([
      'a: vite (pid 7). Dash could not end it.',
    ]);
  });
});

describe('archiveTask / restore', () => {
  it('stops the session, archives, and emits; restore clears it', async () => {
    db.tasks.push({ id: 'a', projectId: 'p1', archivedAt: null } as Task);
    const seen: string[] = [];
    const on = ({ projectId }: { projectId: string }) => seen.push(projectId);
    taskEvents.on('task-changed', on);
    try {
      await archiveTask('a');
      expect(stopTaskSession).toHaveBeenCalledWith('a', 'task_archived');
      expect(db.tasks[0]!.archivedAt).toBe('now');
      await restoreTask('a');
      expect(db.tasks[0]!.archivedAt).toBeNull();
    } finally {
      taskEvents.off('task-changed', on);
    }
    expect(seen).toEqual(['p1', 'p1']);
  });

  it("closes a worktree task's ports.json watch while it is archived, and restoring arms it again", async () => {
    const dir = os.tmpdir();
    db.tasks.push({
      id: 'ported',
      projectId: 'p1',
      path: dir,
      useWorktree: true,
      archivedAt: null,
    } as Task);
    const dashDir = path.join(dir, '.dash');
    portsConfigWatcher.watch('ported', dir);
    expect(folderWatches.open).toContain(dashDir);
    await archiveTask('ported');
    expect(folderWatches.open).not.toContain(dashDir);
    await restoreTask('ported');
    expect(folderWatches.open).toContain(dashDir);
    portsConfigWatcher.unwatch('ported');
  });

  it("ends the task's shell and service terminals, but leaves the agent pane to the session stop", async () => {
    db.tasks.push({ id: 'a', projectId: 'p1', archivedAt: null } as Task);
    ptysForTask.list = ['a', 'shell:a', 'shell:a:2', 'service:a:web'];
    await archiveTask('a');
    expect(ptysForTask.killed).toEqual(['shell:a', 'shell:a:2', 'service:a:web']);
    expect(stopTaskSession).toHaveBeenCalledWith('a', 'task_archived');
  });
});

const mayStillRun = (description: string, whole = description) => ({
  kind: 'warning',
  title: 'Fix login may have left something running',
  description,
  whole,
  key: 'left-running:a',
  lasting: true,
});
/** Archives task a, and waits for what it left to end. */
const archiveAndEnd = async () => (await archiveTask('a')).ended;
const deleteAndEnd = async () => (await deleteTask('a', { deleteWorktreeDir: true })).left;

describe.each([
  ['archiving', archiveAndEnd, stopTaskSession],
  ['deleting', deleteAndEnd, removeTaskSession],
])('what the session left running, on %s a task', (_what, run, endsSession) => {
  const started = { processes: [{ pid: 7 }], apart: [] };
  beforeEach(() => {
    db.tasks.push({ id: 'a', name: 'Fix login', projectId: 'p1', archivedAt: null } as Task);
    toasts.mockClear();
    health.sessionProcesses.mockReset().mockResolvedValue(started);
    health.endSurvivors.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('is read twice while the session runs, and ended once it has stopped', async () => {
    const order: string[] = [];
    const first = { processes: [], apart: [] };
    health.sessionProcesses.mockImplementation(async (_id, before) => {
      order.push('read');
      return before ? started : first;
    });
    endsSession.mockImplementationOnce(async () => void order.push('session'));
    health.endSurvivors.mockImplementationOnce(async () => {
      order.push('end');
      return null;
    });
    expect(await run()).toBeNull();
    expect(order).toEqual(['read', 'read', 'session', 'end']);
    expect(health.sessionProcesses.mock.calls).toEqual([
      ['a', null],
      ['a', first],
    ]);
    expect(health.endSurvivors).toHaveBeenCalledWith(started);
    expect(toasts).not.toHaveBeenCalled();
  });

  it('that could not be read still lets the session stop, and the person is told', async () => {
    health.sessionProcesses.mockRejectedValue(new Error('no listing'));
    endsSession.mockClear();
    await run();
    expect(endsSession).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("the session's processes were not read"),
      expect.any(Error),
    );
    expect(toasts.mock.calls).toEqual([
      [
        mayStillRun(
          'Look for what you started there: Dash could not read all its session was running.',
        ),
      ],
    ]);
  });

  it('is told of once when it could not all be read, nor all be ended', async () => {
    health.sessionProcesses.mockResolvedValueOnce(started).mockRejectedValueOnce(new Error('no'));
    health.endSurvivors.mockResolvedValueOnce(STILL_RUNNING);
    expect(await run()).toMatchObject({ processes: STILL_RUNNING.processes });
    expect(health.endSurvivors).toHaveBeenCalledWith(started);
    expect(toasts.mock.calls).toEqual([
      [
        mayStillRun(
          'vite (pid 7). Dash could not end it. Look for what you started there: Dash could not read all its session was running.',
        ),
      ],
    ]);
  });

  it('is no news when only the first reading failed', async () => {
    health.sessionProcesses.mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(started);
    await run();
    expect(health.endSurvivors).toHaveBeenCalledWith(started);
    expect(toasts).not.toHaveBeenCalled();
  });

  it('that may still run is returned, and the person is told', async () => {
    health.endSurvivors.mockResolvedValueOnce(STILL_RUNNING);
    expect(await run()).toEqual(STILL_RUNNING);
    expect(toasts.mock.calls).toEqual([[mayStillRun('vite (pid 7). Dash could not end it.')]]);
  });

  it('does not fail the task when ending it breaks, and the person is told', async () => {
    health.endSurvivors.mockRejectedValueOnce(new Error('a bug'));
    await run();
    expect(toasts.mock.calls).toEqual([[mayStillRun('Dash could not check what still runs.')]]);
  });
});

describe('what the session left running, when ending the session failed', () => {
  const started = { processes: [{ pid: 7 }], apart: [] };
  beforeEach(() => {
    db.tasks.push({
      id: 'a',
      name: 'Fix login',
      projectId: 'p1',
      archivedAt: null,
      useWorktree: true,
    } as Task);
    health.sessionProcesses.mockReset().mockResolvedValue(started);
    health.endSurvivors.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it.each([
    ['archive, what it runs read', archiveAndEnd, async () => started, [7]],
    ['archive, that not read', archiveAndEnd, () => Promise.reject(new Error('no listing')), []],
    ['delete', deleteAndEnd, async () => started, [7]],
  ])(
    'is left alone, as the session may still run, and the person is told once: %s',
    async (_what, run, read, pids) => {
      health.sessionProcesses.mockImplementation(read);
      for (const end of [stopTaskSession, removeTaskSession]) {
        end.mockReset().mockRejectedValue(new Error('no answer'));
      }
      worktree.removeWorktree.mockClear();
      toasts.mockClear();
      expect((await run())!.processes.map((p) => p.pid)).toEqual(pids);
      for (const end of [stopTaskSession, removeTaskSession]) end.mockReset();
      // The task goes either way.
      const row = db.tasks.find((t) => t.id === 'a');
      expect(row ? row.archivedAt : worktree.removeWorktree.mock.calls.length).toBe(
        row ? 'now' : 1,
      );
      expect(health.endSurvivors).not.toHaveBeenCalled();
      expect(toasts.mock.calls).toEqual([
        [
          mayStillRun(
            `${pids.length > 0 ? 'vite (pid 7). ' : ''}Dash could not stop the task's session, which may still run.`,
          ),
        ],
      ]);
    },
  );

  it('is no news on archive of a task that was asleep', async () => {
    health.sessionProcesses.mockResolvedValue(null as never);
    stopTaskSession.mockRejectedValueOnce(new Error('no answer'));
    toasts.mockClear();
    expect(await archiveAndEnd()).toBeNull();
    expect(toasts).not.toHaveBeenCalled();
  });

  it('is ended on delete, before the worktree goes', async () => {
    worktree.removeWorktree.mockClear();
    health.endSurvivors.mockImplementationOnce(async () => {
      expect(worktree.removeWorktree).not.toHaveBeenCalled();
      return null;
    });
    await deleteTask('a', { deleteWorktreeDir: true });
    expect(health.endSurvivors).toHaveBeenCalledWith(started);
    expect(worktree.removeWorktree).toHaveBeenCalledOnce();
  });
});

it('archives the row before it ends what the session left, so a wake meanwhile is refused', async () => {
  db.tasks.push({ id: 'a', projectId: 'p1', archivedAt: null } as Task);
  let archivedAt: unknown;
  let finish = () => {};
  health.endSurvivors.mockImplementationOnce(async () => {
    archivedAt = db.tasks.find((t) => t.id === 'a')!.archivedAt;
    await new Promise<void>((resolve) => (finish = resolve));
    return STILL_RUNNING;
  });
  // Resolves while that goes on.
  const { ended } = await archiveTask('a');
  expect(archivedAt).toBe('now');
  finish();
  expect(await ended).toEqual(STILL_RUNNING);
});

describe("the orchestrator's rows", () => {
  beforeEach(() => {
    db.projects.push({
      id: ORCHESTRATOR_PROJECT_ID,
      name: 'Orchestrator',
      path: '/data',
    } as Project);
    db.tasks.push({
      id: ORCHESTRATOR_TASK_ID,
      projectId: ORCHESTRATOR_PROJECT_ID,
      archivedAt: null,
    } as Task);
  });

  it('refuses to archive or delete the orchestrator or its project, whoever asks', async () => {
    const refused = "Dash's orchestrator can't be archived or deleted";
    await expect(archiveTask(ORCHESTRATOR_TASK_ID)).rejects.toThrow(refused);
    await expect(deleteTask(ORCHESTRATOR_TASK_ID, {})).rejects.toThrow(refused);
    await expect(archiveProject(ORCHESTRATOR_PROJECT_ID)).rejects.toThrow(refused);
    await expect(deleteProject(ORCHESTRATOR_PROJECT_ID, {})).rejects.toThrow(refused);
    expect(stopTaskSession).not.toHaveBeenCalled();
    expect(removeTaskSession).not.toHaveBeenCalled();
    expect(db.tasks.find((t) => t.id === ORCHESTRATOR_TASK_ID)?.archivedAt).toBeNull();
    expect(db.projects.some((p) => p.id === ORCHESTRATOR_PROJECT_ID)).toBe(true);
  });

  it("refuses to turn its Dash access off, and takes the person's other settings, Yolo and auto-sleep included", () => {
    expect(() => updateTask(ORCHESTRATOR_TASK_ID, { dashAccess: false })).toThrow(
      "Dash's orchestrator keeps Dash access",
    );
    expect(() => updateTask(ORCHESTRATOR_TASK_ID, { model: 'opus' })).not.toThrow();
    expect(() => updateTask(ORCHESTRATOR_TASK_ID, { protected: false })).not.toThrow();
    expect(() =>
      updateTask(ORCHESTRATOR_TASK_ID, { permissionMode: 'bypassPermissions' }),
    ).not.toThrow();
  });

  it('refuses it extra arguments that append a system prompt, which a task may take', () => {
    const launchOptions = { extraArgs: '--append-system-prompt=x' };
    expect(() => updateTask(ORCHESTRATOR_TASK_ID, { launchOptions })).toThrow(
      "Extra arguments: --append-system-prompt is the orchestrator's Role prompt; change it there.",
    );
    db.tasks.push({ id: 'plain', projectId: 'p1', archivedAt: null } as Task);
    expect(() => updateTask('plain', { launchOptions })).not.toThrow();
  });

  it('makes no other task in its project, and none from the boot setup without Dash access', async () => {
    const input = {
      kind: 'in-place-no-git',
      projectId: ORCHESTRATOR_PROJECT_ID,
      name: 'Second',
      permissionMode: 'default',
      model: 'default',
    } as const;
    for (const source of ['ui', 'api'] as const) {
      await expect(createTask(input, { startSession: false, source })).rejects.toThrow(
        "Dash's orchestrator's project holds only the orchestrator",
      );
    }
    await expect(
      createTask(
        { ...input, dashAccess: false },
        { startSession: false, source: 'builtin', id: 'again' },
      ),
    ).rejects.toThrow("Dash's orchestrator keeps Dash access");
    expect(db.tasks.filter((t) => t.projectId === ORCHESTRATOR_PROJECT_ID)).toHaveLength(1);
  });
});

describe('the task lifecycle and the modules above it', () => {
  const lifecycle = {
    disposeLanguageServers: vi.fn(async (_worktreePath: string) => {}),
    cancelWizards: vi.fn(async (_taskId: string) => {}),
    forgetConversation: vi.fn((_taskId: string) => {}),
  };
  beforeEach(() => {
    lifecycle.disposeLanguageServers.mockClear();
    lifecycle.cancelWizards.mockClear();
    lifecycle.forgetConversation.mockClear();
    setTaskLifecyclePort(lifecycle);
  });

  it("archiving a task stops its worktree's language servers", async () => {
    db.tasks.push({ id: 'a', projectId: 'p1', path: '/wt/a', archivedAt: null } as Task);
    await archiveTask('a');
    expect(lifecycle.disposeLanguageServers).toHaveBeenCalledWith('/wt/a');
    expect(lifecycle.cancelWizards).not.toHaveBeenCalled();
    expect(lifecycle.forgetConversation).not.toHaveBeenCalled();
  });

  it('deleting a task stops its language servers and cancels its wizard runs', async () => {
    db.tasks.push({
      id: 'del',
      projectId: 'p1',
      name: 'x',
      branch: 'x-abc',
      path: '/wt/x',
      useWorktree: true,
      archivedAt: null,
    } as Task);
    await deleteTask('del', {});
    expect(lifecycle.disposeLanguageServers).toHaveBeenCalledWith('/wt/x');
    expect(lifecycle.cancelWizards).toHaveBeenCalledWith('del');
    expect(lifecycle.forgetConversation).toHaveBeenCalledWith('del');
  });
});

describe('a main task', () => {
  const parentOf = (id: string) => db.tasks.find((t) => t.id === id)?.parentTaskId;
  const open = () => db.tasks.filter((t) => !t.archivedAt).map((t) => t.id);
  beforeEach(() => {
    const had = (id: string, parentTaskId: string | null = null) =>
      ({
        id,
        projectId: 'p1',
        name: id,
        parentTaskId,
        archivedAt: null,
        path: `/wt/${id}`,
      }) as Task;
    db.tasks = [had('main'), had('a', 'main'), had('b', 'main'), had('solo')];
  });

  it('takes a task under it and lets one out, each counted, and refuses what would nest deeper', () => {
    updateTask('solo', { parentTaskId: 'main' });
    expect(parentOf('solo')).toBe('main');
    updateTask('a', { parentTaskId: null });
    expect(parentOf('a')).toBeNull();
    expect(captured).toEqual([
      ['task_moved', { to: 'under' }],
      ['task_moved', { to: 'out' }],
    ]);
    expect(() => updateTask('a', { parentTaskId: 'b' })).toThrow(/itself under "main"/);
    expect(() => updateTask('main', { parentTaskId: 'a' })).toThrow(/has tasks under it/);
    expect(parentOf('a')).toBeNull();
    expect(captured).toHaveLength(2);
  });

  it('is neither archived nor deleted, nor any session stopped, without a choice for the tasks under it', async () => {
    const refusal = { code: 'CONFLICT', message: expect.stringMatching(/^2 open tasks are under/) };
    await expect(archiveTask('main')).rejects.toMatchObject(refusal);
    await expect(deleteTask('main', {})).rejects.toMatchObject(refusal);
    expect(open()).toEqual(['main', 'a', 'b', 'solo']);
    expect(stopTaskSession).not.toHaveBeenCalled();
    expect(removeTaskSession).not.toHaveBeenCalled();
  });

  it('is archived with the tasks under it, which keep the link and come back under it', async () => {
    await archiveTask('main', { tasksUnder: 'archive' });
    expect(open()).toEqual(['solo']);
    expect(stopTaskSession.mock.calls.map(([id]) => id).sort()).toEqual(['a', 'b', 'main']);
    expect([parentOf('a'), parentOf('b')]).toEqual(['main', 'main']);
  });

  it('is archived or deleted with the tasks under it moved out, their sessions left alone', async () => {
    await archiveTask('main', { tasksUnder: 'moveOut' });
    expect(open()).toEqual(['a', 'b', 'solo']);
    expect(stopTaskSession.mock.calls.map(([id]) => id)).toEqual(['main']);
    expect([parentOf('a'), parentOf('b')]).toEqual([null, null]);

    updateTask('b', { parentTaskId: 'a' });
    await deleteTask('a', { tasksUnder: 'moveOut' });
    expect(open()).toEqual(['b', 'solo']);
    expect(parentOf('b')).toBeNull();
  });

  it('is deleted with the tasks under it archived, never deleted', async () => {
    await deleteTask('main', { tasksUnder: 'archive' });
    expect(db.tasks.map((t) => [t.id, !!t.archivedAt])).toEqual([
      ['a', true],
      ['b', true],
      ['solo', false],
    ]);
  });

  it('with only archived tasks under it goes without a question, as does a task with none', async () => {
    for (const t of db.tasks) if (t.parentTaskId) t.archivedAt = '2026-01-01';
    await archiveTask('main');
    await archiveTask('solo');
    expect(open()).toEqual([]);
  });
});
