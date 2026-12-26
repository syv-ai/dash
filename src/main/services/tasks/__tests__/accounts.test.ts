import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

/* Tasks on two accounts, by Dash's own database and sessions: only `claude` is a stand-in, which
   answers by the config folder in its environment, as Claude Code does. */

const m = vi.hoisted(() => ({
  userData: '',
  claude: (_dir: string, _args: string[], _cwd?: string): string => '',
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => m.userData,
    getLocale: () => 'en-US',
    getVersion: () => '0.0.0',
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false },
}));
vi.mock('@main/utils/broadcast');
vi.mock('@main/claudeContract/driftReporter', () => ({
  reportFindings: vi.fn(),
  reportDrift: vi.fn(),
}));
vi.mock('@main/utils/cliExec', () => ({
  execCli: async (
    _file: string,
    args: string[],
    opts: { cwd?: string; env: Record<string, string> },
  ) => ({ stdout: m.claude(opts.env.CLAUDE_CONFIG_DIR ?? '', args, opts.cwd), stderr: '' }),
}));
vi.mock('@main/services/claude/claudeCli', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findClaudePath: async () => '/usr/local/bin/claude',
  isClaudeVersionAtLeast: () => true,
  requireSupportedClaude: async () => {},
}));
vi.mock('@main/services/worktree/WorktreeService', () => ({
  worktreeService: {
    createWorktree: async (_p: string, name: string) => ({
      branch: name,
      path: path.join(root, 'wt', name),
    }),
    removeWorktree: async () => {},
  },
}));

import { databaseService as db } from '@main/db';
import { accountsService, homeAt, homeOf, startHomeOf } from '@main/services/claude';
import { memoryWatcher } from '@main/services/memory';
import { supervisorService, taskSessionService } from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { chooseAccount, heldAccount, removeAccount } from '../accountChoice';
import { adoptSession, createTask, deleteTask } from '../taskLifecycle';

pinPlatform('linux');

let root: string;
let work: { id: string; dir: string };
let projectId: string;
let made: number;
/** Each folder's jobs. */
const jobs = new Map<string, Map<string, { sessionId: string; cwd: string }>>();
const jobsIn = (dir: string) => jobs.get(dir) ?? jobs.set(dir, new Map()).get(dir)!;
/** Every folder a `claude --bg` was run in, and what it resumed. */
let started: { dir: string; resumed: string | null }[];
const own = () => path.join(root, 'claude');

function claude(dir: string, args: string[], cwd = ''): string {
  const [verb = '', id = ''] = args;
  if (verb === '--bg') {
    const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1]! : null;
    started.push({ dir, resumed });
    const sessionId = resumed ?? `${(++made).toString(16).padStart(8, '0')}-s`;
    jobsIn(dir).set(sessionId.slice(0, 8), { sessionId, cwd });
    fs.mkdirSync(path.join(dir, 'jobs', sessionId.slice(0, 8), 'tmp'), { recursive: true });
    return `backgrounded · ${sessionId.slice(0, 8)} · t`;
  }
  if (verb === 'agents') {
    return JSON.stringify(
      [...jobsIn(dir)].map(([job, j]) => ({ id: job, ...j, status: 'idle', pid: 1 })),
    );
  }
  if (verb === 'rm') jobsIn(dir).delete(id);
  return '';
}

/** The person's first message in the task's session: Claude Code writes its transcript then. */
function say(taskId: string): void {
  const task = db.getTask(taskId)!;
  const dir = homeOf(task).projectDir(task.path);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${task.sessionId}.jsonl`), '{}\n');
}

const create = async (name: string, over: object = {}) =>
  (
    await createTask(
      {
        kind: 'worktree-new-branch',
        projectId,
        name,
        baseRef: 'main',
        pushRemote: false,
        permissionMode: 'default',
        model: 'default',
        ...over,
      },
      { source: 'ui', startSession: false },
    )
  ).task;
const lastStart = () => started.at(-1);

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-accounts-')));
  m.userData = path.join(root, 'userData');
  m.claude = claude;
  made = 0;
  started = [];
  jobs.clear();
  vi.stubEnv('CLAUDE_CONFIG_DIR', own());
  vi.stubEnv('HOME', path.join(root, 'home'));
  vi.spyOn(telemetryService, 'capture').mockReturnValue(true);
  db.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  accountsService.start();
  const { id, configDir } = accountsService.add({ name: 'Work', folder: path.join(root, 'work') });
  work = { id, dir: configDir! };
  projectId = db.saveProject({ name: 'p', path: path.join(root, 'repo') }).id;
});
afterEach(async () => {
  db.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await removeDir(root);
});

describe('which account a task starts on', () => {
  it("is its own, else its main task's, its project's, the app's", async () => {
    const main = await create('main');
    const under = await create('under', { parentTaskId: main.id });
    const homes = () => [main, under].map((t) => startHomeOf(t.id).id);
    expect(homes()).toEqual(['default', 'default']);

    await chooseAccount({ scope: 'app' }, work.id);
    expect(homes()).toEqual([work.id, work.id]);
    await chooseAccount({ scope: 'project', id: projectId }, 'default');
    expect(homes()).toEqual(['default', 'default']);
    await chooseAccount({ scope: 'task', id: main.id }, work.id);
    expect(homes()).toEqual([work.id, work.id]);
    await chooseAccount({ scope: 'task', id: under.id }, 'default');
    expect(homes()).toEqual([work.id, 'default']);
    // Never the other way round.
    await chooseAccount({ scope: 'task', id: main.id }, null);
    await chooseAccount({ scope: 'task', id: under.id }, work.id);
    expect(homes()).toEqual(['default', work.id]);
  });

  it('puts two tasks side by side, each with its own folder, jobs and one same job id', async () => {
    const a = await create('a');
    const b = await create('b', { account: work.id });
    await taskSessionService.start(a.id);
    made = 0;
    await taskSessionService.start(b.id);
    expect(started.map((s) => s.dir)).toEqual([own(), work.dir]);
    expect([a, b].map((t) => db.getTask(t.id)!.jobId)).toEqual(['00000001', '00000001']);
    expect([a, b].map((t) => db.getTask(t.id)!.sessionHome)).toEqual(['default', work.id]);

    await taskSessionService.restart(b.id);
    expect([...jobsIn(own()).keys()]).toEqual(['00000001']);
    expect([...jobsIn(work.dir).keys()]).toEqual([]);
  });

  it('refuses an account Dash does not have, and leaves no task behind', async () => {
    await expect(create('a', { account: 'gone' })).rejects.toThrow(/no longer in Dash/);
    expect(db.getTasks(projectId)).toEqual([]);
  });
});

describe('a task with a conversation', () => {
  it('stays on its account whatever the levels say, and is refused another', async () => {
    const task = await create('a');
    const place = { scope: 'task', id: task.id } as const;
    await taskSessionService.start(task.id);
    expect(heldAccount(place)).toBeNull();
    say(task.id);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    expect(heldAccount(place)).toBe('default');
    const { sessionId } = db.getTask(task.id)!;
    await taskSessionService.restartAndStart(task.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });

    await expect(chooseAccount({ scope: 'task', id: task.id }, work.id)).rejects.toThrow(
      /has a conversation on the account Default/,
    );
    expect(db.getLevelValue('account', { scope: 'task', id: task.id })).toBeNull();
  });

  it('starts on the account the levels give after a fresh restart, with nothing of the old one', async () => {
    const task = await create('a');
    await taskSessionService.start(task.id);
    say(task.id);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    await taskSessionService.restart(task.id, { fresh: true });
    expect(startHomeOf(task.id).id).toBe(work.id);
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
    expect(db.getTask(task.id)!.sessionHome).toBe(work.id);
  });

  it("does not resume a conversation that is in another account's folder", async () => {
    const task = await create('a');
    await taskSessionService.start(task.id);
    say(task.id);
    const { sessionId } = db.getTask(task.id)!;
    // As Dash finds it when it closed between a fresh restart and the start after it.
    db.noteTaskSession(
      task.id,
      sessionId!,
      path.join(homeOf(task.id).projectDir(task.path), `${sessionId}.jsonl`),
    );
    db.setTaskSession(task.id, { jobId: null, sessionId: null });
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
  });
});

it('moves a session nobody wrote to, as it holds no conversation', async () => {
  const task = await create('a');
  await taskSessionService.start(task.id);
  await supervisorService.refresh('test');
  await chooseAccount({ scope: 'task', id: task.id }, work.id);
  expect([...jobsIn(own()).keys()]).toEqual([]);
  expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
  expect(db.getTask(task.id)!.sessionHome).toBe(work.id);
});

describe("a copy of the main task's conversation", () => {
  it("is refused on another account than the main task's, and made on its own", async () => {
    const main = await create('main');
    await taskSessionService.start(main.id);
    say(main.id);
    const copy = { parentTaskId: main.id, copyConversation: true };
    await expect(create('b', { ...copy, account: work.id })).rejects.toThrow(
      /is on the account Default/,
    );
    const task = await create('c', copy);
    // The copy to come is in that account already: a change above moves it no more.
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    expect(startHomeOf(task.id).id).toBe('default');
    await expect(chooseAccount({ scope: 'task', id: task.id }, work.id)).rejects.toThrow(
      /has a conversation/,
    );
  });
});

describe('removing an account', () => {
  it('is refused with the name of all that use it: a level, or a conversation, archived too', async () => {
    const task = await create('fix login', { account: work.id });
    await taskSessionService.start(task.id);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    await chooseAccount({ scope: 'app' }, work.id);
    expect(() => removeAccount(work.id)).toThrow(/Work is still in use, by .*all of Dash/);
    await chooseAccount({ scope: 'app' }, null);
    expect(() => removeAccount(work.id)).toThrow(/in use, by .*\bp\b/);
    await chooseAccount({ scope: 'project', id: projectId }, null);
    db.setLevelValue('account', { scope: 'task', id: task.id }, null);
    db.archiveTask(task.id);
    expect(() => removeAccount(work.id)).toThrow(/in use, by fix login\./);

    await deleteTask(task.id, {});
    removeAccount(work.id);
    expect(accountsService.list().map((a) => a.id)).toEqual(['default']);
    expect(fs.existsSync(work.dir)).toBe(true);
  });
});

it('keeps an adopted session in the account it was started in', async () => {
  jobsIn(work.dir).set('cccc3333', { sessionId: 'cccc3333-s', cwd: path.join(root, 'wt', 'x') });
  const task = await adoptSession(projectId, { home: work.id, jobId: 'cccc3333' });
  expect(startHomeOf(task).id).toBe(work.id);
  expect(homeAt({ scope: 'task', id: task.id }).id).toBe('default');
});

it('tells the task list which account a start has put a task on', async () => {
  const task = await create('a', { account: work.id });
  const heard = vi.fn();
  taskSessionService.connect({ sessionAccess: () => null, taskListChanged: heard });
  await taskSessionService.start(task.id);
  expect(heard).toHaveBeenCalledWith(projectId);
});

it("asks for trust by the state file of the task's own account", async () => {
  const task = await create('a', { account: work.id });
  const said = `Workspace not trusted. Run \`claude\` in ${task.path} once and accept the trust prompt`;
  m.claude = (dir, args, cwd) => (args[0] === '--bg' ? said : claude(dir, args, cwd));
  expect(await taskSessionService.start(task.id)).toEqual({ needsTrust: task.path });
  const trust = { projects: { [task.path]: { hasTrustDialogAccepted: true } } };
  fs.mkdirSync(own(), { recursive: true });
  fs.writeFileSync(path.join(own(), '.claude.json'), JSON.stringify(trust));
  expect(await taskSessionService.recheckTrust(task.id)).toBe(false);
  fs.writeFileSync(path.join(work.dir, '.claude.json'), JSON.stringify(trust));
  expect(await taskSessionService.recheckTrust(task.id)).toBe(true);
});

it("follows a project's memory to the folder of its account", async () => {
  await memoryWatcher.start(db.getAllProjects());
  const memory = () => memoryWatcher.watchedDir(projectId);
  expect(memory()?.startsWith(own())).toBe(true);
  await chooseAccount({ scope: 'project', id: projectId }, work.id);
  expect(memory()?.startsWith(work.dir)).toBe(true);
  memoryWatcher.dispose();
});

it('counts a choice by its level alone, and forgets it with its task', async () => {
  const capture = vi.mocked(telemetryService.capture);
  const task = await create('a', { account: work.id });
  const levels = () => capture.mock.calls.filter(([event]) => event === 'setting_level_set');
  expect(levels()).toEqual([['setting_level_set', { setting: 'account', level: 'task' }]]);
  await chooseAccount({ scope: 'task', id: task.id }, null);
  expect(levels()).toHaveLength(1);
  await chooseAccount({ scope: 'task', id: task.id }, work.id);
  await deleteTask(task.id, {});
  expect(db.getLevelsSetTo('account', work.id)).toEqual([]);
});
