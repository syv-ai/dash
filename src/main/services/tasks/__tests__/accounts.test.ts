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
  /** Holds every `claude --bg` while set. */
  gate: null as Promise<void> | null,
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
  ) => {
    if (args[0] === '--bg') await m.gate;
    return { stdout: m.claude(opts.env.CLAUDE_CONFIG_DIR ?? '', args, opts.cwd), stderr: '' };
  },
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
import { accountsService, homeAt, homeOf } from '@main/services/claude';
import { readLevel } from '@main/services/levels';
import { memoryWatcher } from '@main/services/memory';
import { startHomeOf, supervisorService, taskSessionService } from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { chooseAccount, heldAccount, removeAccount } from '../accountChoice';
import { adoptSession, createTask, deleteTask, updateTask } from '../taskLifecycle';

pinPlatform('linux');

let root: string;
let work: { id: string; dir: string };
let projectId: string;
let made: number;
/** Each folder's jobs. */
const jobs = new Map<string, Map<string, { sessionId: string; cwd: string; pid?: number }>>();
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
    jobsIn(dir).set(sessionId.slice(0, 8), { sessionId, cwd, pid: 1 });
    fs.mkdirSync(path.join(dir, 'jobs', sessionId.slice(0, 8), 'tmp'), { recursive: true });
    // Claude Code makes the project's memory folder as a session starts.
    fs.mkdirSync(path.join(dir, 'projects'), { recursive: true });
    return `backgrounded · ${sessionId.slice(0, 8)} · t`;
  }
  if (verb === 'agents') {
    return JSON.stringify([...jobsIn(dir)].map(([job, j]) => ({ id: job, ...j, status: 'idle' })));
  }
  if (verb === 'stop') delete jobsIn(dir).get(id)?.pid;
  if (verb === 'rm') jobsIn(dir).delete(id);
  return '';
}

/** The person's first message in the task's session: Claude Code writes its transcript then. */
function say(taskId: string): string {
  const task = db.getTask(taskId)!;
  const dir = homeOf(task).projectDir(task.path);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${task.sessionId}.jsonl`), '{}\n');
  return dir;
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
const at = (id: string) => ({ scope: 'task', id }) as const;
const ownAccount = (id: string) => readLevel('account', at(id)).own;
/** The account the task's session is in, on record. */
const isIn = (id: string) => db.getTask(id)!.sessionHome;
/** A task whose session runs on the default account. */
const running = async (name: string, over: object = {}) => {
  const task = await create(name, over);
  await taskSessionService.start(task.id);
  return task;
};
/** Hold `claude --bg` until the answer is called. */
const holdStarts = () => {
  let open = () => {};
  m.gate = new Promise((resolve) => (open = resolve));
  return open;
};
/** Wait for `n` dispatches to be held at the gate or done, by the start's own bookkeeping. */
const startUnderWayIn = (home: string) =>
  vi.waitFor(() => expect(taskSessionService.startsIn(home)).toHaveLength(1));

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-accounts-')));
  m.userData = path.join(root, 'userData');
  m.claude = claude;
  m.gate = null;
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
    expect(heldAccount(place)).toEqual({ value: 'default', setsUnder: false });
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

  it('goes on in its newest recorded one where it has no current session, whatever the levels say', async () => {
    const task = await create('old');
    // As a task from before Dash kept its session, or Dash closed between a restart and its start.
    const file = path.join(homeOf(task).projectDir(task.path), 'aaaa1111-s.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}\n');
    db.noteTaskSession(task.id, 'aaaa1111-s', file);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    expect(startHomeOf(task.id).id).toBe('default');
    expect(heldAccount(at(task.id))?.value).toBe('default');
    await expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(/account Default/);
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: 'aaaa1111-s' });
  });
});

describe("a conversation in an account's folder that can't be read", () => {
  const away = {
    'its transcripts unreadable': [
      (projects: string) => fs.chmodSync(projects, 0o000),
      (projects: string) => fs.chmodSync(projects, 0o700),
    ],
    'the folder gone, as with its disk': [
      (projects: string) => fs.renameSync(path.dirname(projects), `${path.dirname(projects)}-away`),
      (projects: string) => fs.renameSync(`${path.dirname(projects)}-away`, path.dirname(projects)),
    ],
  } as const;

  it.each(Object.entries(away))(
    'is neither moved off nor restarted: %s',
    async (_, [hide, show]) => {
      const task = await running('a', { account: work.id });
      say(task.id);
      const { sessionId, jobId } = db.getTask(task.id)!;
      const projects = path.join(work.dir, 'projects');
      hide(projects);
      try {
        const words = /can't read the folder of the account Work .*conversation is safe there/;
        await expect(chooseAccount(at(task.id), 'default')).rejects.toThrow(words);
        await expect(taskSessionService.restartAndStart(task.id)).rejects.toThrow(words);
        expect(startHomeOf(task.id).id).toBe(work.id);
      } finally {
        show(projects);
      }
      expect(ownAccount(task.id)).toBe(work.id);
      expect(db.getTask(task.id)).toMatchObject({ sessionId, jobId });
      expect(jobsIn(work.dir).get(jobId!)?.pid).toBe(1);
      await taskSessionService.restartAndStart(task.id);
      expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
    },
  );

  it('is told from one that is simply gone, and from an account no session has written in', async () => {
    const lost = await running('lost');
    fs.rmSync(path.join(say(lost.id), `${db.getTask(lost.id)!.sessionId}.jsonl`));
    await chooseAccount(at(lost.id), work.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });

    fs.rmSync(path.join(work.dir, 'projects'), { recursive: true });
    await chooseAccount(at(lost.id), 'default');
    expect(lastStart()).toEqual({ dir: own(), resumed: null });
  });
});

describe('a session nobody wrote to', () => {
  const changesAbove = {
    'the app': () => chooseAccount({ scope: 'app' }, work.id),
    'its project': () => chooseAccount({ scope: 'project', id: projectId }, work.id),
    'its main task': (main: string) => chooseAccount(at(main), work.id),
  };

  it.each(Object.entries(changesAbove))(
    'starts again on the new account of %s',
    async (_, change) => {
      const main = await create('main');
      const task = await running('a', { parentTaskId: main.id });
      const other = db.saveProject({ name: 'q', path: path.join(root, 'other') }).id;
      const elsewhere = await running('b', { projectId: other, account: 'default' });
      const job = db.getTask(elsewhere.id)!.jobId!;
      await change(main.id);
      await vi.waitFor(() => expect(isIn(task.id)).toBe(work.id));
      expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
      expect([...jobsIn(own()).keys()]).toEqual([job]);
      expect(started).toHaveLength(3);
    },
  );

  it('starts again as its task goes under a main task on another account, and out of it', async () => {
    const main = await create('main', { account: work.id });
    const task = await running('a');
    updateTask(task.id, { parentTaskId: main.id });
    await vi.waitFor(() => expect(isIn(task.id)).toBe(work.id));
    await supervisorService.refresh('test');
    updateTask(task.id, { parentTaskId: null });
    await vi.waitFor(() => expect(isIn(task.id)).toBe('default'));
  });

  it('is left asleep by a change above, and starts on the new account next time', async () => {
    const task = await running('a');
    await taskSessionService.stop(task.id, 'manual');
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    // Behind the change in the task's queue.
    await taskSessionService.stop(task.id, 'manual');
    expect(started).toHaveLength(1);
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
    expect(jobsIn(own()).size).toBe(0);
  });

  it("moves with its task's own choice, asleep or not, and with no job on record", async () => {
    const task = await running('a');
    await chooseAccount(at(task.id), work.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
    expect([jobsIn(own()).size, isIn(task.id)]).toEqual([0, work.id]);

    await taskSessionService.stop(task.id, 'manual');
    await chooseAccount(at(task.id), 'default');
    expect([jobsIn(work.dir).size, started.length]).toEqual([0, 2]);

    await taskSessionService.start(task.id);
    db.setTaskSession(task.id, { jobId: null, sessionId: db.getTask(task.id)!.sessionId });
    await chooseAccount(at(task.id), work.id);
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
  });

  it('moves once a start under way as the choice was made has landed', async () => {
    const task = await create('a');
    const open = holdStarts();
    const start = taskSessionService.start(task.id);
    await startUnderWayIn('default');
    const choice = chooseAccount(at(task.id), work.id);
    open();
    await Promise.all([start, choice]);
    expect(isIn(task.id)).toBe(work.id);
  });

  it('stays when its first message comes while the change waits behind a start', async () => {
    const [chosen, above] = [await create('a'), await create('b')];
    const open = holdStarts();
    const starts = [chosen, above].map((t) => taskSessionService.start(t.id));
    await vi.waitFor(() => expect(taskSessionService.startsIn('default')).toHaveLength(2));
    const choice = chooseAccount(at(chosen.id), work.id);
    const refused = expect(choice).rejects.toThrow(/has a conversation on the account Default/);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    for (const [i, start] of starts.entries()) {
      void start.then(() => say([chosen, above][i]!.id));
    }
    open();
    await refused;
    await taskSessionService.stop(above.id, 'manual');
    expect([chosen, above].map((t) => isIn(t.id))).toEqual(['default', 'default']);
    expect(ownAccount(chosen.id)).toBeNull();
    expect(started).toHaveLength(2);
  });

  it("keeps its task's account when it can't start on the new one, for the pane that waits too", async () => {
    const task = await running('a');
    m.claude = (dir, args, cwd) => {
      if (args[0] === '--bg' && dir === work.dir) throw new Error('boom');
      return claude(dir, args, cwd);
    };
    const refused = expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(/boom/);
    const next = taskSessionService.start(task.id);
    await refused;
    await next;
    expect(ownAccount(task.id)).toBeNull();
    expect(isIn(task.id)).toBe('default');
    expect(telemetryService.capture).not.toHaveBeenCalledWith(
      'setting_level_set',
      expect.anything(),
    );
  });
});

describe('a main task with a conversation', () => {
  it('sets and clears the account of the tasks under it, its own conversation staying', async () => {
    const main = await running('main');
    say(main.id);
    const { jobId } = db.getTask(main.id)!;
    await expect(chooseAccount(at(main.id), work.id)).rejects.toThrow(/has a conversation/);
    const under = await running('under', { parentTaskId: main.id });

    await chooseAccount(at(main.id), work.id);
    await vi.waitFor(() => expect(isIn(under.id)).toBe(work.id));
    expect(startHomeOf(main.id).id).toBe('default');
    expect(db.getTask(main.id)!.jobId).toBe(jobId);
    expect(heldAccount(at(main.id))).toEqual({ value: 'default', setsUnder: true });
    expect(heldAccount(at(under.id))).toBeNull();

    await chooseAccount(at(main.id), null);
    await vi.waitFor(() => expect(isIn(under.id)).toBe('default'));
  });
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

  it('is refused while a start on it is under way, though no level says it any more', async () => {
    const task = await create('fix login', { account: work.id });
    const open = holdStarts();
    const start = taskSessionService.start(task.id);
    await startUnderWayIn(work.id);
    db.setLevelValue('account', at(task.id), null);
    expect(() => removeAccount(work.id)).toThrow(/"fix login" is starting on Work/);
    open();
    await start;
    expect(homeOf(task.id).id).toBe(work.id);
  });

  it('is refused for a conversation in it that is no longer its task’s current one', async () => {
    const task = await running('fix login', { account: work.id });
    const dir = say(task.id);
    const { sessionId } = db.getTask(task.id)!;
    db.noteTaskSession(task.id, sessionId!, path.join(dir, `${sessionId}.jsonl`));
    db.setTaskSession(task.id, { jobId: null, sessionId: null });
    db.setLevelValue('account', at(task.id), null);
    expect(() => removeAccount(work.id)).toThrow(/in use, by fix login\./);
  });

  it('is not held up by what a main task set for tasks no longer under it', async () => {
    const main = await running('main');
    say(main.id);
    const under = await create('under', { parentTaskId: main.id });
    await chooseAccount(at(main.id), work.id);
    expect(() => removeAccount(work.id)).toThrow(/in use, by main\./);
    updateTask(under.id, { parentTaskId: null });
    removeAccount(work.id);
    expect(ownAccount(main.id)).toBeNull();
  });
});

it('keeps an adopted session in the account it was started in', async () => {
  jobsIn(work.dir).set('cccc3333', { sessionId: 'cccc3333-s', cwd: path.join(root, 'wt', 'x') });
  const task = await adoptSession(projectId, { home: work.id, jobId: 'cccc3333' });
  say(task.id);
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
