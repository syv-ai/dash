import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pinPlatform, windowsLacks } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { retryWhileHeld } from '@shared/whileHeld';

/* Tasks on two accounts, by Dash's own database and sessions: only `claude` is a stand-in, which
   answers by the config folder in its environment, as Claude Code does. */

const m = vi.hoisted(() => ({
  userData: '',
  /** Holds every `claude --bg` while set. */
  gate: null as Promise<void> | null,
  claude: (_dir: string, _args: string[], _cwd?: string): string | Promise<string> => '',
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
    return { stdout: await m.claude(opts.env.CLAUDE_CONFIG_DIR ?? '', args, opts.cwd), stderr: '' };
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

import { ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import { databaseService as db } from '@main/db';
import {
  DEFAULT_HOME,
  accountsService,
  homeAt,
  homeOf,
  sessionTranscriptPath,
  tokenStatsService,
} from '@main/services/claude';
import { readLevel } from '@main/services/levels';
import { memoryWatcher } from '@main/services/memory';
import {
  hasConversation,
  startHomeOf,
  supervisorService,
  taskSessionService,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { chooseAccount, countTasksByAccount, placedAccount, removeAccount } from '../accountChoice';
import { ensureOrchestratorTask } from '../orchestratorTask';
import { adoptSession, createTask, deleteTask, updateTask } from '../taskLifecycle';

pinPlatform('linux');

let root: string;
let work: { id: string; dir: string };
let projectId: string;
let made: number;
/** A job: the session it was started with, and the one it is in `now`, where /clear or /resume took it on. */
type Job = { sessionId: string; now?: string; cwd: string; pid?: number };
/** Each folder's jobs. */
const jobs = new Map<string, Map<string, Job>>();
const jobsIn = (dir: string) => jobs.get(dir) ?? jobs.set(dir, new Map()).get(dir)!;
/** Every folder a `claude --bg` was run in, and what it resumed. */
let started: { dir: string; resumed: string | null }[];
const own = () => path.join(root, 'claude');

/** Have the job's state file name the session its next wake resumes. */
function writeState(dir: string, jobId: string): void {
  const { sessionId, now } = jobsIn(dir).get(jobId)!;
  fs.mkdirSync(path.join(dir, 'jobs', jobId, 'tmp'), { recursive: true });
  const state = { sessionId, resumeSessionId: now ?? sessionId };
  fs.writeFileSync(path.join(dir, 'jobs', jobId, 'state.json'), JSON.stringify(state));
}

function claude(dir: string, args: string[], cwd = ''): string | Promise<string> {
  const [verb = '', id = ''] = args;
  if (verb === '--bg') {
    const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1]! : null;
    started.push({ dir, resumed });
    const sessionId = resumed ?? `${(++made).toString(16).padStart(8, '0')}-s`;
    jobsIn(dir).set(sessionId.slice(0, 8), { sessionId, cwd, pid: 1 });
    writeState(dir, sessionId.slice(0, 8));
    // Claude Code makes the project's memory folder as a session starts.
    fs.mkdirSync(path.join(dir, 'projects'), { recursive: true });
    return `backgrounded · ${sessionId.slice(0, 8)} · t`;
  }
  if (verb === 'agents') {
    // Asleep, a job is listed by the session it was started with (verified live, 2.1.358).
    const rows = [...jobsIn(dir)].map(([job, { now, ...j }]) => ({
      id: job,
      ...j,
      ...(j.pid && now && { sessionId: now }),
      status: 'idle',
    }));
    return JSON.stringify(rows);
  }
  if (verb === 'stop') delete jobsIn(dir).get(id)?.pid;
  if (verb === 'rm') {
    jobsIn(dir).delete(id);
    return removeDir(path.join(dir, 'jobs', id)).then(() => '');
  }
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

/** /clear, or /resume of an older one, and a message there; no hook of it reached Dash. */
function goesOnIn(taskId: string, sessionId: string): void {
  const task = db.getTask(taskId)!;
  const home = homeOf(task);
  jobsIn(home.configDir()).get(task.jobId!)!.now = sessionId;
  writeState(home.configDir(), task.jobId!);
  fs.mkdirSync(home.projectDir(task.path), { recursive: true });
  fs.writeFileSync(path.join(home.projectDir(task.path), `${sessionId}.jsonl`), '{}\n');
}

/** As a read of the session's transcript counted them. */
const spend = (taskId: string, sessionId: string, totalTokens = 100) =>
  db.recordTokenRead(
    taskId,
    new Map([[sessionId, { totalTokens, totalCostUsd: 0, whole: true }]]),
    null,
  );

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
  // `spend` says what a task spent: a count of these empty transcripts, whenever it lands, says nothing.
  vi.spyOn(tokenStatsService, 'recomputeForTask').mockResolvedValue();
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
    expect(placedAccount(place).held).toBeNull();
    say(task.id);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    expect(placedAccount(place).held).toEqual({ value: 'default', setsUnder: false });
    const { sessionId } = db.getTask(task.id)!;
    await taskSessionService.restartAndStart(task.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });

    await expect(chooseAccount({ scope: 'task', id: task.id }, work.id)).rejects.toThrow(
      /has a conversation on the account Main account/,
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
    expect(placedAccount(at(task.id)).held?.value).toBe('default');
    await expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(/account Main account/);
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: 'aaaa1111-s' });
  });
});

/**
 * Take the account's folder away, as with its disk, or bring it back. Windows
 * moves no folder with a file open in it, and Dash may be reading one still.
 */
const takeAway = (dir: string) => retryWhileHeld(() => fs.promises.rename(dir, `${dir}-away`));
const bringBack = (dir: string) => retryWhileHeld(() => fs.promises.rename(`${dir}-away`, dir));

const noModes = windowsLacks('a folder its owner may not read');

describe("a conversation in an account's folder that can't be read", () => {
  const away = {
    'its transcripts unreadable': {
      skip: noModes,
      hide: async () => fs.chmodSync(path.join(work.dir, 'projects'), 0o000),
      show: async () => fs.chmodSync(path.join(work.dir, 'projects'), 0o700),
    },
    'the folder gone, as with its disk': {
      skip: false,
      hide: () => takeAway(work.dir),
      show: () => bringBack(work.dir),
    },
  };

  for (const [name, { skip, hide, show }] of Object.entries(away)) {
    it.skipIf(skip)(`is neither moved off nor restarted: ${name}`, async () => {
      const task = await running('a', { account: work.id });
      say(task.id);
      const { sessionId, jobId } = db.getTask(task.id)!;
      spend(task.id, sessionId!);
      await hide();
      try {
        const words = /can't read the folder of the account Work .*conversation is safe there/;
        await expect(chooseAccount(at(task.id), 'default')).rejects.toThrow(words);
        await expect(taskSessionService.restartAndStart(task.id)).rejects.toThrow(words);
        expect(() => hasConversation(db.getTask(task.id)!)).toThrow(words);
        expect(startHomeOf(task.id).id).toBe(work.id);
      } finally {
        await show();
      }
      expect(ownAccount(task.id)).toBe(work.id);
      expect(db.getTask(task.id)).toMatchObject({ sessionId, jobId });
      expect(jobsIn(work.dir).get(jobId!)?.pid).toBe(1);
      await taskSessionService.restartAndStart(task.id);
      expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
    });
  }

  it('is refused where `projects` is a link to a disk that is away', async () => {
    const task = await running('a', { account: work.id });
    const [disk, projects] = [path.join(root, 'disk'), path.join(work.dir, 'projects')];
    fs.rmSync(projects, { recursive: true });
    fs.mkdirSync(disk);
    fs.symlinkSync(disk, projects, 'junction');
    say(task.id);
    spend(task.id, db.getTask(task.id)!.sessionId!);
    await takeAway(disk);
    await expect(chooseAccount(at(task.id), 'default')).rejects.toThrow(/can't read/);
    expect(isIn(task.id)).toBe(work.id);
  });

  describe.each(['its current session', 'one recorded'])('at a start, in %s', (which) => {
    const awayTask = async (tokens: number) => {
      const task = await running('a', { account: work.id });
      const { sessionId } = db.getTask(task.id)!;
      const dir = say(task.id);
      const file = path.join(dir, `${sessionId}.jsonl`);
      db.noteTaskSession(task.id, sessionId!, file);
      spend(task.id, sessionId!, tokens);
      if (which === 'one recorded') db.setTaskSession(task.id, { jobId: null, sessionId: null });
      jobsIn(work.dir).clear();
      await takeAway(work.dir);
      return { id: task.id, sessionId };
    };

    it('is refused, and goes on once the folder is back', async () => {
      const { id, sessionId } = await awayTask(100);
      await expect(taskSessionService.start(id)).rejects.toThrow(/conversation is safe there/);
      expect(started).toHaveLength(1);
      await bringBack(work.dir);
      await taskSessionService.start(id);
      expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
    });

    it('starts where the task never spent a token, so has none', async () => {
      const { id } = await awayTask(0);
      await taskSessionService.start(id);
      expect(started).toHaveLength(2);
    });

    it('starts afresh where the person asks for that', async () => {
      const { id } = await awayTask(100);
      await taskSessionService.restartAndStart(id, { fresh: true });
      expect(lastStart()?.resumed).toBeNull();
    });
  });

  it.skipIf(noModes).each([
    ['restarted', (id: string) => taskSessionService.restartAndStart(id), own],
    ['moved', (id: string) => chooseAccount(at(id), work.id), () => work.dir],
  ])('holds up no task that has none: it is %s', async (_, act, to) => {
    const task = await running('a');
    // One left by a `claude` run as another user.
    const other = path.join(own(), 'projects', 'another');
    fs.mkdirSync(other);
    fs.chmodSync(other, 0o000);
    try {
      await act(task.id);
    } finally {
      fs.chmodSync(other, 0o700);
    }
    expect(lastStart()).toEqual({ dir: to(), resumed: null });
  });

  it('is no matter to one found in another account, where none is known to be in it', async () => {
    const task = await running('a', { account: work.id });
    goesOnIn(task.id, 'aaaa1111-s');
    spend(task.id, db.getTask(task.id)!.sessionId!);
    db.noteTaskSession(task.id, 'aaaa1111-s');
    db.setTaskSession(task.id, { jobId: null, sessionId: null });
    const file = path.join(own(), 'projects');
    fs.mkdirSync(own(), { recursive: true });
    // Nothing that can be listed.
    fs.writeFileSync(file, '');
    await taskSessionService.start(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: 'aaaa1111-s' });
  });

  it('is not passed over for an older one that can be read', async () => {
    const task = await running('a');
    for (const [home, id] of [
      ['default', 'aaaa1111-s'],
      [work.id, 'bbbb2222-s'],
    ] as const) {
      const file = path.join(accountsService.home(home)!.projectDir(task.path), `${id}.jsonl`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{}\n');
      db.noteTaskSession(task.id, id, file);
      spend(task.id, id);
    }
    db.setTaskSession(task.id, { jobId: null, sessionId: null });
    await takeAway(work.dir);
    await expect(taskSessionService.start(task.id)).rejects.toThrow(/account Work/);
    await bringBack(work.dir);
  });

  it.skipIf(noModes)('is held up by no other folder than its own', async () => {
    const main = await running('main');
    say(main.id);
    const task = await create('a');
    const copy = await create('b', { parentTaskId: main.id, copyConversation: true });
    const other = path.join(own(), 'projects', 'another');
    fs.mkdirSync(other, { recursive: true });
    fs.chmodSync(other, 0o000);
    try {
      for (const [{ id, path: cwd }, written] of [
        [task, 'aaaa1111-s'],
        [copy, 'bbbb1111-s'],
      ] as const) {
        const dir = DEFAULT_HOME.projectDir(cwd);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${written}.jsonl`), '{}\n');
        spend(id, written);
        for (const session of [written, `${id}-unwritten`]) {
          db.noteTaskSession(id, session, path.join(dir, `${session}.jsonl`));
        }
        await taskSessionService.start(id);
        expect(lastStart()?.resumed).toBe(written);
      }
    } finally {
      fs.chmodSync(other, 0o700);
    }
  });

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

/** Its transcript, where the session went into another worktree while Dash was closed. */
const sayElsewhere = (taskId: string) => {
  const dir = homeOf(taskId).projectDir(path.join(root, 'wt', 'other'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${db.getTask(taskId)!.sessionId}.jsonl`), '{}\n');
};

it('finds a conversation by its id in a folder Dash has not heard of, at every level', async () => {
  const main = await create('main');
  const task = await running('a', { parentTaskId: main.id });
  const { sessionId } = db.getTask(task.id)!;
  sayElsewhere(task.id);
  for (const change of [
    () => chooseAccount({ scope: 'app' }, work.id),
    () => chooseAccount({ scope: 'project', id: projectId }, work.id),
    () => chooseAccount(at(main.id), work.id),
  ]) {
    await change();
    await taskSessionService.start(task.id);
    expect(db.getTask(task.id)).toMatchObject({ sessionId, sessionHome: 'default' });
  }
  expect(started).toHaveLength(1);
  await expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(/has a conversation/);
  await taskSessionService.stop(task.id, 'manual');
  await taskSessionService.start(task.id);
  await taskSessionService.restartAndStart(task.id);
  expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
});

describe('a session that /clear or /resume took on to another conversation', () => {
  const NEXT = 'aaaa1111-s';
  /** Asleep in it; `listed`: whether Dash listed the session while it ran in it. */
  const asleepIn = async (listed: boolean) => {
    const task = await running('a');
    await supervisorService.refresh('test');
    goesOnIn(task.id, NEXT);
    if (listed) await supervisorService.refresh('test');
    delete jobsIn(own()).get(db.getTask(task.id)!.jobId!)!.pid;
    if (listed) await supervisorService.refresh('test');
    return task;
  };

  describe.each([
    ['listed there', true],
    ['asleep before a listing saw it', false],
  ])('%s', (_, listed) => {
    it('stays on its account at a start, and is refused another', async () => {
      const task = await asleepIn(listed);
      await chooseAccount({ scope: 'project', id: projectId }, work.id);
      await expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(/has a conversation/);
      await taskSessionService.start(task.id);
      expect([isIn(task.id), started.length]).toEqual(['default', 1]);
    });

    it('goes on there after a restart, and after a delete that failed', async () => {
      const task = await asleepIn(listed);
      await taskSessionService.restartAndStart(task.id);
      expect(lastStart()).toEqual({ dir: own(), resumed: NEXT });
      goesOnIn(task.id, 'bbbb2222-s');
      // The task is to go, and then doesn't: its session has by then.
      const discard = () => Promise.reject(new Error('in use'));
      const whileRunning = async () => {};
      await expect(
        taskSessionService.remove(task.id, { whileRunning, wouldNotStop: () => {}, discard }),
      ).rejects.toThrow('in use');
      await taskSessionService.start(task.id);
      expect(lastStart()).toEqual({ dir: own(), resumed: 'bbbb2222-s' });
    });

    it('is what a task under it copies', async () => {
      const main = await asleepIn(listed);
      const copy = await create('b', { parentTaskId: main.id, copyConversation: true });
      await taskSessionService.start(copy.id);
      expect(lastStart()).toEqual({ dir: own(), resumed: NEXT });
    });
  });

  it('is its session on record from the next listing on, asleep since when it was', async () => {
    const task = await running('a');
    goesOnIn(task.id, NEXT);
    delete jobsIn(own()).get(db.getTask(task.id)!.jobId!)!.pid;
    db.markTaskSessionStopped(task.id);
    const { sessionStoppedAt } = db.getTask(task.id)!;
    await supervisorService.refresh('test');
    await supervisorService.refresh('test');
    expect(db.getTask(task.id)).toMatchObject({ sessionId: NEXT, sessionStoppedAt });
    expect(db.getTaskSessions(task.id).map((s) => s.sessionId)).toContain(NEXT);
  });

  it("is not forgotten for the one the listing names while the job's state can't be read", async () => {
    const task = await asleepIn(true);
    const { jobId } = db.getTask(task.id)!;
    fs.rmSync(path.join(own(), 'jobs', jobId!, 'state.json'));
    await supervisorService.refresh('test');
    expect(db.getTask(task.id)!.sessionId).toBe(NEXT);
  });

  it('goes on there after a restart whose listing fails', async () => {
    const task = await asleepIn(false);
    m.claude = (dir, args, cwd) => {
      if (args[0] === 'agents') throw new Error('no answer');
      return claude(dir, args, cwd);
    };
    await taskSessionService.restartAndStart(task.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: NEXT });
  });

  it('is found where its id was never looked up', async () => {
    const task = await asleepIn(false);
    db.setTaskSession(task.id, { jobId: db.getTask(task.id)!.jobId, sessionId: null });
    db.setLevelValue('account', { scope: 'project', id: projectId }, work.id);
    await taskSessionService.start(task.id);
    expect(isIn(task.id)).toBe('default');
  });
});

it('starts, restarts and wakes a first task where Claude Code has never run', async () => {
  const task = await create('a');
  expect(fs.existsSync(own())).toBe(false);
  await taskSessionService.start(task.id);
  await taskSessionService.restartAndStart(task.id);
  const { jobId } = db.getTask(task.id)!;
  await taskSessionService.stop(task.id, 'manual');
  await taskSessionService.start(task.id);
  expect(started).toEqual(Array(2).fill({ dir: own(), resumed: null }));
  expect(db.getTask(task.id)!.jobId).toBe(jobId);
});

describe('a session nobody wrote to', () => {
  const changesAbove = {
    'the app': () => chooseAccount({ scope: 'app' }, work.id),
    'its project': () => chooseAccount({ scope: 'project', id: projectId }, work.id),
    'its main task': (main: string) => chooseAccount(at(main), work.id),
  };

  it.each(Object.entries(changesAbove))(
    'is left running by a change of %s, and starts on the new account next time',
    async (_, change) => {
      const main = await create('main');
      const task = await running('a', { parentTaskId: main.id });
      const { jobId } = db.getTask(task.id)!;
      await change(main.id);
      await taskSessionService.start(task.id);
      await taskSessionService.reload(task.id);
      expect(db.getTask(task.id)).toMatchObject({ jobId, sessionHome: 'default' });
      expect(started).toHaveLength(1);
      await supervisorService.refresh('test');
      expect(placedAccount(at(task.id))).toEqual({ held: null, runsOn: 'default' });

      await taskSessionService.stop(task.id, 'manual');
      await supervisorService.refresh('test');
      expect(placedAccount(at(task.id)).runsOn).toBeNull();
      await taskSessionService.start(task.id);
      expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
      expect([jobsIn(own()).size, isIn(task.id)]).toEqual([0, work.id]);
    },
  );

  it('is left running as its task goes under a main task on another account', async () => {
    const main = await create('main', { account: work.id });
    const task = await running('a');
    const { jobId } = db.getTask(task.id)!;
    updateTask(task.id, { parentTaskId: main.id });
    await taskSessionService.start(task.id);
    expect(db.getTask(task.id)).toMatchObject({ jobId, sessionHome: 'default' });
    // A restart the person asks for starts the next one.
    await taskSessionService.restartAndStart(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
  });

  it('is left alone by a choice of the account it is on', async () => {
    const task = await running('a');
    await chooseAccount(at(task.id), 'default');
    expect(started).toHaveLength(1);
  });

  it('is kept when its first message comes in the last moment before a choice ends it', async () => {
    const task = await running('a');
    const { sessionId } = db.getTask(task.id)!;
    let listings = 0;
    m.claude = (dir, args, cwd) => {
      // The restart's own listing: the choice's was the first.
      if (args[0] === 'agents' && dir === own() && ++listings === 2) say(task.id);
      return claude(dir, args, cwd);
    };
    await expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(/has a conversation/);
    expect(db.getTask(task.id)).toMatchObject({ sessionId, sessionHome: 'default' });
    expect([started.length, ownAccount(task.id)]).toEqual([1, null]);
  });

  it('goes on in the conversation whose first message comes in the last moment before a restart', async () => {
    const task = await running('a');
    const { sessionId } = db.getTask(task.id)!;
    m.claude = (dir, args, cwd) => {
      if (args[0] === 'agents' && started.length === 1) say(task.id);
      return claude(dir, args, cwd);
    };
    await taskSessionService.restartAndStart(task.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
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

  it('stays when its first message comes while a choice waits behind a start', async () => {
    const task = await create('a');
    const open = holdStarts();
    const start = taskSessionService.start(task.id);
    await startUnderWayIn('default');
    const choice = chooseAccount(at(task.id), work.id);
    const refused = expect(choice).rejects.toThrow(
      /has a conversation on the account Main account/,
    );
    void start.then(() => say(task.id));
    open();
    await refused;
    expect([isIn(task.id), ownAccount(task.id), started.length]).toEqual(['default', null, 1]);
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
    expect(startHomeOf(under.id).id).toBe(work.id);
    expect(startHomeOf(main.id).id).toBe('default');
    expect(db.getTask(main.id)!.jobId).toBe(jobId);
    expect(placedAccount(at(main.id)).held).toEqual({ value: 'default', setsUnder: true });
    expect(placedAccount(at(under.id)).held).toBeNull();

    await chooseAccount(at(main.id), null);
    expect(startHomeOf(under.id).id).toBe('default');
  });
});

describe("a copy of the main task's conversation", () => {
  it("is refused on another account than the main task's, and made on its own", async () => {
    const main = await create('main');
    await taskSessionService.start(main.id);
    say(main.id);
    const copy = { parentTaskId: main.id, copyConversation: true };
    await expect(create('b', { ...copy, account: work.id })).rejects.toThrow(
      /is on the account Main account/,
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

it('counts the open tasks on each account: by their session, else by where they would start', async () => {
  await running('here');
  await create('asleep');
  await create('own', { account: work.id });
  expect(countTasksByAccount()).toEqual({ default: 2, [work.id]: 1 });
  // What runs stays where it is; the other goes along.
  await chooseAccount({ scope: 'project', id: projectId }, work.id);
  expect(countTasksByAccount()).toEqual({ default: 1, [work.id]: 2 });

  db.archiveTask((await create('done')).id);
  expect(countTasksByAccount()).toEqual({ default: 1, [work.id]: 2 });
  db.setProjectArchived(projectId, true);
  expect(countTasksByAccount()).toEqual({});

  // Its own task counts, as Remove refuses for it.
  await ensureOrchestratorTask(m.userData);
  await chooseAccount(at(ORCHESTRATOR_TASK_ID), work.id);
  expect(countTasksByAccount()).toEqual({ [work.id]: 1 });
  expect(() => removeAccount(work.id)).toThrow(/in use/);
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
  writeState(work.dir, 'cccc3333');
  const task = await adoptSession(projectId, { home: work.id, jobId: 'cccc3333' });
  say(task.id);
  expect(startHomeOf(task).id).toBe(work.id);
  expect(homeAt({ scope: 'task', id: task.id }).id).toBe('default');
});

it("finds a task's conversation in the account its session is in", async () => {
  const task = await running('a', { account: work.id });
  const { sessionId } = db.getTask(task.id)!;
  const file = path.join(say(task.id), `${sessionId}.jsonl`);
  expect(file.startsWith(work.dir)).toBe(true);
  // What a level says since moves no conversation.
  db.setLevelValue('account', { scope: 'task', id: task.id }, 'default');
  expect(sessionTranscriptPath(db.getTask(task.id)!)).toBe(file);
});

it('tells the task list which account a start has put a task on', async () => {
  const task = await create('a', { account: work.id });
  const heard = vi.fn();
  taskSessionService.connect({
    sessionAccess: () => null,
    taskListChanged: heard,
    conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
  });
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
