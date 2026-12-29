import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as originalFs from 'original-fs';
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
  activityMonitor,
  ptyRegistry,
  hasConversation,
  onTaskSessionNoted,
  startHomeOf,
  supervisorService,
  taskSessionService,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { broadcast } from '@main/utils/broadcast';
import { chooseAccount, countTasksByAccount, placedAccount, removeAccount } from '../accountChoice';
import { conversationMoves } from '../ConversationMoves';
import { ensureOrchestratorTask } from '../orchestratorTask';
import { adoptSession, createTask, deleteTask, updateTask } from '../taskLifecycle';

pinPlatform('linux');

let root: string;
let work: { id: string; dir: string };
let projectId: string;
let made: number;
/** A job: the session it was started with, and the one it is in `now`, where /clear or /resume took it on. */
type Job = { sessionId: string; now?: string; cwd: string; pid?: number; status?: string };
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
      status: 'idle',
      ...j,
      ...(j.pid && now && { sessionId: now }),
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
  vi.mocked(broadcast).mockClear();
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
      /has a conversation on Main account. To move it/,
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
    await expect(chooseAccount(at(task.id), work.id)).rejects.toThrow(
      /has a conversation on Main account/,
    );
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
        const words = /can't read Work's folder now.*conversation is safe there/;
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
    await expect(taskSessionService.start(task.id)).rejects.toThrow(/can't read Work's folder/);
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
      /has a conversation on Main account. To move it/,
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

describe("moving a task's conversation to another account", () => {
  /** What follows a turn's end takes several steps, and a busy machine its time. */
  const eventually = (check: () => unknown) => vi.waitFor(check, { timeout: 10_000 });
  /** What Claude Code keeps of a conversation, whose account it is among it. */
  const SAID = '{"type":"session-owner","account":"a"}\n{"type":"user"}\n';
  /** `from`: the account the person saw it on as they asked. */
  const move = (id: string, to = work.id, from = isIn(id) ?? 'default') =>
    conversationMoves.move(id, to, from);
  /** Everything an account's folder has of the task's session. */
  const filesIn = (dir: string, id: string): string[] => {
    const { sessionId } = db.getTask(id)!;
    const projects = path.join(dir, 'projects');
    if (!fs.existsSync(projects)) return [];
    const all = fs.readdirSync(projects, { recursive: true, encoding: 'utf8' });
    return all.filter((f) => f.includes(sessionId!)).map((f) => path.basename(f));
  };
  const WHOLE = (id: string) => {
    const { sessionId } = db.getTask(id)!;
    return expect.arrayContaining([sessionId, `${sessionId}.jsonl`, 'agent-1.jsonl']);
  };
  /** A task on the default account that somebody has written to, and that ran a subagent. */
  const written = async (name = 'a', over: object = {}) => {
    const task = await running(name, over);
    const dir = say(task.id);
    const { sessionId } = db.getTask(task.id)!;
    fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), SAID);
    fs.mkdirSync(path.join(dir, sessionId!, 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(dir, sessionId!, 'subagents', 'agent-1.jsonl'), '{}\n');
    spend(task.id, sessionId!);
    return { id: task.id, sessionId: sessionId! };
  };
  const expectIn = (id: string, account: string) => {
    const [here, other] = account === work.id ? [work.dir, own()] : [own(), work.dir];
    expect(filesIn(here, id)).toEqual(WHOLE(id));
    expect(filesIn(other, id)).toEqual([]);
    expect(isIn(id)).toBe(account);
  };
  const failing = (verb: string, dir: string, err: Error) => {
    m.claude = (at, args, cwd) => {
      if (args[0] === verb && at === dir) throw err;
      return claude(at, args, cwd);
    };
  };

  it('goes on there with all of it as it was, and back again the same way', async () => {
    const { id, sessionId } = await written();
    const ran: string[][] = [];
    m.claude = (dir, args, cwd) => {
      ran.push(args);
      return claude(dir, args, cwd);
    };
    expect(await move(id)).toEqual({ outcome: 'there', on: work.id });
    expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
    expectIn(id, work.id);
    const { path: folder } = db.getTask(id)!;
    const file = path.join(homeOf(id).projectDir(folder), `${sessionId}.jsonl`);
    expect(fs.readFileSync(file, 'utf8')).toBe(SAID);
    expect(db.getTaskSessions(id)).toEqual([{ sessionId, transcriptPath: file }]);
    expect(ownAccount(id)).toBe(work.id);
    expect(jobsIn(own()).size).toBe(0);
    expect(ran.flat()).not.toContain('--allow-account-switch');
    expect(telemetryService.capture).toHaveBeenCalledWith('task_account_switched', {
      after_turn: false,
    });

    await move(id, 'default');
    expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
    expectIn(id, 'default');
    expect(jobsIn(work.dir).size).toBe(0);
  });

  it('tells who shows the conversation once it is there', async () => {
    const { id } = await written();
    const seen: unknown[] = [];
    const stop = onTaskSessionNoted((taskId) => seen.push([taskId, isIn(taskId)]));
    await move(id);
    stop();
    expect(seen.at(-1)).toEqual([id, work.id]);
  });

  it('is asked for by no change of a level, its own included', async () => {
    const { id } = await written();
    await chooseAccount({ scope: 'app' }, work.id);
    await chooseAccount({ scope: 'project', id: projectId }, work.id);
    await expect(chooseAccount(at(id), work.id)).rejects.toThrow(/has a conversation/);
    await taskSessionService.restartAndStart(id);
    expectIn(id, 'default');
  });

  it('takes the scratch files along, their links with them', async () => {
    const { id } = await written();
    const tmp = (dir: string) => path.join(dir, 'jobs', db.getTask(id)!.jobId!, 'tmp');
    fs.mkdirSync(path.join(tmp(own()), 'notes'));
    fs.writeFileSync(path.join(tmp(own()), 'notes', 'a'), 'n');
    // To a folder: on Windows a link to a file isn't made again (scratchLinks.ts).
    fs.symlinkSync(path.join(tmp(own()), 'notes'), path.join(tmp(own()), 'link'), 'junction');
    await move(id);
    const link = path.join(tmp(work.dir), 'link');
    // Windows may end a junction's path with a separator.
    await eventually(() => {
      expect(path.relative(path.join(tmp(work.dir), 'notes'), fs.readlinkSync(link))).toBe('');
      expect(fs.readFileSync(path.join(link, 'a'), 'utf8')).toBe('n');
    });
  });

  describe('that fails', () => {
    const cases: Record<string, { arrange: () => void; says: RegExp }> = {
      'as its files are copied': {
        // Where they go leads to a disk that is away.
        arrange: () => {
          const dir = path.basename(DEFAULT_HOME.projectDir(path.join(root, 'wt', 'a')));
          fs.mkdirSync(path.join(work.dir, 'projects'), { recursive: true });
          const at = path.join(work.dir, 'projects', dir);
          fs.symlinkSync(path.join(root, 'away'), at, 'junction');
        },
        says: /while copying the conversation. It stays where it is/,
      },
      'as Claude Code refuses to start there': {
        arrange: () => failing('--bg', work.dir, new Error('started with another account')),
        says: /started with another account/,
      },
      'as the job it made there does not start': {
        arrange: () => {
          m.claude = async (dir, args, cwd) => {
            const said = await claude(dir, args, cwd);
            const isThere = args[0] === '--bg' && dir === work.dir;
            return isThere ? `${said}\ncouldn't start a background session` : said;
          };
        },
        says: /did not start a session/,
      },
    };
    it.each(Object.entries(cases))('%s, is all put back', async (_, { arrange, says }) => {
      const { id, sessionId } = await written();
      arrange();
      await expect(move(id)).rejects.toThrow(says);
      expectIn(id, 'default');
      expect(ownAccount(id)).toBeNull();
      expect(jobsIn(work.dir).size).toBe(0);
      expect(telemetryService.capture).not.toHaveBeenCalledWith(
        'task_account_switched',
        expect.anything(),
      );
      m.claude = claude;
      await taskSessionService.start(id);
      expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
    });

    it('as its scratch files cannot be set aside, leaves it in the job it has', async () => {
      const { id } = await written();
      const { jobId } = db.getTask(id)!;
      fs.writeFileSync(path.join(own(), 'jobs', jobId!, 'tmp', 'notes'), 'n');
      // In the way of the folder they are kept in.
      fs.writeFileSync(path.join(m.userData, 'scratchpads'), '');
      await expect(move(id)).rejects.toThrow(/scratchpad/);
      expectIn(id, 'default');
      expect(db.getTask(id)!.jobId).toBe(jobId);
      expect([...jobsIn(own()).keys()]).toEqual([jobId]);
    });

    it('with its start cut off, stays there, as that may still come', async () => {
      const { id, sessionId } = await written();
      failing('--bg', work.dir, Object.assign(new Error('timed out'), { killed: true }));
      await move(id);
      expectIn(id, work.id);
      expect(broadcast).toHaveBeenCalledWith(
        'app:toast',
        expect.objectContaining({ title: "a didn't restart" }),
      );
      m.claude = claude;
      await taskSessionService.start(id);
      expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
    });
  });

  /** Where the task's transcript is in the account at `dir`, or would be. */
  const transcriptAt = (dir: string, id: string) =>
    path.join(
      dir,
      path.relative(own(), DEFAULT_HOME.projectDir(db.getTask(id)!.path)),
      `${db.getTask(id)!.sessionId}.jsonl`,
    );
  const LATE = '{"type":"user","late":1}\n';
  const toasts = () =>
    vi
      .mocked(broadcast)
      .mock.calls.flatMap(([channel, toast]) =>
        channel === 'app:toast' ? [toast as { title: string; description: string }] : [],
      );

  describe('from a session that will not end', () => {
    it.each(['stop', 'agents'])('is refused, all as it was: `%s` fails', async (verb) => {
      const { id } = await written();
      const { jobId } = db.getTask(id)!;
      let isStopping = false;
      m.claude = (dir, args, cwd) => {
        isStopping ||= args[0] === 'stop';
        if (dir === own() && isStopping && [verb, 'stop', 'rm'].includes(args[0]!)) {
          throw new Error('timed out');
        }
        return claude(dir, args, cwd);
      };
      await expect(move(id)).rejects.toThrow(/may still run on Main account/);
      expectIn(id, 'default');
      expect(db.getTask(id)!.jobId).toBe(jobId);
      expect(jobsIn(own()).get(jobId!)?.pid).toBe(1);
      expect(started).toHaveLength(1);
    });

    it('waits a moment for a listing that trails the end', async () => {
      const { id } = await written();
      const { jobId, sessionId } = db.getTask(id)!;
      let endedAt = 0;
      m.claude = async (dir, args, cwd) => {
        const said = await claude(dir, args, cwd);
        if (args[0] === 'stop') endedAt = Date.now();
        const isTrailing = dir === own() && endedAt > 0 && Date.now() - endedAt < 250;
        return args[0] === 'agents' && isTrailing
          ? JSON.stringify([{ id: jobId, sessionId, cwd: '/', status: 'idle', pid: 1 }])
          : said;
      };
      await move(id);
      expectIn(id, work.id);
    });

    it('is refused where another process of the same session runs there', async () => {
      const { id, sessionId } = await written();
      jobsIn(own()).set('eeee5555', { sessionId, cwd: '/terminal', pid: 7 });
      await expect(move(id)).rejects.toThrow(/may still run on Main account/);
      expectIn(id, 'default');
      expect(started).toHaveLength(1);
    });

    it('stays with the job a refused start left there, when that one will not end', async () => {
      const { id, sessionId } = await written();
      m.claude = async (dir, args, cwd) => {
        if (dir === work.dir && ['stop', 'rm'].includes(args[0]!)) throw new Error('timed out');
        const said = await claude(dir, args, cwd);
        const isThere = args[0] === '--bg' && dir === work.dir;
        return isThere ? `${said}\ncouldn't start a background session` : said;
      };
      await move(id);
      expectIn(id, work.id);
      expect(db.getTask(id)).toMatchObject({ jobId: sessionId.slice(0, 8), sessionId });
      expect(toasts()).toContainEqual(expect.objectContaining({ title: "a didn't restart" }));
    });
  });

  it('is refused, its session running on, where Claude Code does not answer on the other account', async () => {
    const { id } = await written();
    const { jobId } = db.getTask(id)!;
    m.claude = (dir, args, cwd) => {
      if (dir === work.dir) throw new Error('broken');
      return claude(dir, args, cwd);
    };
    await expect(move(id)).rejects.toThrow(/didn't answer on Work, so .* stays where it is/);
    expectIn(id, 'default');
    expect(db.getTask(id)!.jobId).toBe(jobId);
    expect(jobsIn(own()).get(jobId!)?.pid).toBe(1);
    expect(started).toHaveLength(1);
    expect(toasts()).toEqual([]);
  });

  describe('refused by a start that names no job', () => {
    /** What its session is there by then: the connection to its supervisor broke. */
    const breaksOff = (then: (dir: string, args: string[]) => void = () => {}) => {
      m.claude = async (dir, args, cwd) => {
        then(dir, args);
        const said = await claude(dir, args, cwd);
        if (args[0] === '--bg' && dir === work.dir) throw new Error('socket hang up');
        return said;
      };
    };

    it('stays with the session that runs there all the same, as its job', async () => {
      const { id, sessionId } = await written();
      breaksOff();
      expect(await move(id)).toEqual({ outcome: 'there', on: work.id });
      expectIn(id, work.id);
      const jobId = sessionId.slice(0, 8);
      expect(db.getTask(id)).toMatchObject({ jobId, sessionId });
      await taskSessionService.start(id);
      expect(started).toHaveLength(2);
      expect(toasts()).toEqual([]);
    });

    it('sees one that the listing shows a moment later', async () => {
      const { id } = await written();
      let brokeAt = 0;
      m.claude = async (dir, args, cwd) => {
        const said = await claude(dir, args, cwd);
        if (dir !== work.dir) return said;
        if (args[0] === '--bg') {
          brokeAt = Date.now();
          throw new Error('socket hang up');
        }
        return args[0] === 'agents' && Date.now() - brokeAt < 250 ? '[]' : said;
      };
      await move(id);
      expectIn(id, work.id);
    });

    it('stays there while the listing cannot say', async () => {
      const { id, sessionId } = await written();
      let isAway = false;
      breaksOff((dir, args) => {
        isAway ||= args[0] === '--bg' && dir === work.dir;
        if (isAway && dir === work.dir && args[0] === 'agents') throw new Error('no listing');
      });
      await move(id);
      expectIn(id, work.id);
      expect(toasts()).toContainEqual(expect.objectContaining({ title: "a didn't restart" }));
      m.claude = claude;
      await taskSessionService.start(id);
      expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
    });
  });

  describe('refused by a start that wrote to it first', () => {
    const MODE = '{"type":"mode"}\n';
    const refused = async () => {
      const { id } = await written();
      const [kept, spare] = [transcriptAt(own(), id), transcriptAt(work.dir, id)];
      m.claude = (dir, args, cwd) => {
        if (args[0] === '--bg' && dir === work.dir) {
          fs.appendFileSync(spare, MODE);
          throw new Error('started with another account');
        }
        return claude(dir, args, cwd);
      };
      await expect(move(id)).rejects.toThrow(/started with another account/);
      m.claude = claude;
      return { id, kept, spare };
    };

    it('says where more of it is, once, and why a retry goes no further', async () => {
      const { id, kept, spare } = await refused();
      await taskSessionService.start(id);
      const said = toasts().filter(({ title }) => /two copies/.test(title));
      expect(said).toHaveLength(1);
      expect(said[0]!.description).toMatch(/Main account.*Work/);
      expect(said[0]!.description).not.toMatch(/after the move/);
      const again = await move(id).catch((err: Error) => err.message);
      expect(again).toMatch(/copy .* on Work has more in it.*nothing is lost/is);
      expect(again).toContain(path.basename(spare));
      expect([kept, spare].map((file) => fs.readFileSync(file, 'utf8'))).toEqual([
        SAID,
        SAID + MODE,
      ]);
      expect(isIn(id)).toBe('default');
    });

    it('says so without a name once the account that copy is on has left Dash', async () => {
      const lab = accountsService.add({ name: 'Lab', folder: path.join(root, 'lab') });
      const { id, spare } = await refused();
      removeAccount(work.id);
      const said = await move(id, lab.id).catch((err: Error) => err.message);
      expect(said).toMatch(/copy .* on an account no longer in Dash has more in it/);
      expect(said).toContain(path.basename(spare));
    });

    it.each([
      ['the conversation has all of it by then', (kept: string) => fs.appendFileSync(kept, MODE)],
      ['the person has deleted it', (_: string, spare: string) => fs.rmSync(spare)],
    ])('moves on a retry once %s', async (_, arrange) => {
      const { id, kept, spare } = await refused();
      arrange(kept, spare);
      await move(id);
      expectIn(id, work.id);
    });
  });

  describe('whose old copy has gone on by itself', () => {
    const afterCrash = async () => {
      const { id, sessionId } = await written();
      await taskSessionService.restart(id);
      const [spare, kept] = [transcriptAt(own(), id), transcriptAt(work.dir, id)];
      fs.cpSync(path.dirname(spare), path.dirname(kept), { recursive: true });
      db.placeConversation(id, { home: work.id, sessionId, transcript: kept, spare });
      return { id, sessionId, spare, kept };
    };

    it.each([
      ['its transcript', (file: string) => file],
      [
        "a subagent's",
        (file: string) => path.join(file.replace('.jsonl', ''), 'subagents', 'agent-1.jsonl'),
      ],
    ])('keeps both, and says so once: %s', async (_, which) => {
      const { id, spare, kept } = await afterCrash();
      fs.appendFileSync(which(spare), LATE);
      await taskSessionService.start(id);
      expect(fs.readFileSync(which(spare), 'utf8')).toContain(LATE);
      expect(fs.readFileSync(kept, 'utf8')).toBe(SAID);
      await taskSessionService.restartAndStart(id);
      const said = toasts().filter(({ title }) => /two copies/.test(title));
      expect(said).toHaveLength(1);
      expect(said[0]!.description).toMatch(/Work.*Main account/);
      const refusal = await move(id, 'default').catch((err: Error) => err.message);
      expect(refusal).toMatch(/copy .* on Main account has more in it.*nothing is lost/is);
    });

    it('deletes it where only the kept one went on', async () => {
      const { id, kept } = await afterCrash();
      fs.appendFileSync(kept, LATE);
      await taskSessionService.start(id);
      expectIn(id, work.id);
      expect(toasts()).toEqual([]);
    });
  });

  it('is put back when its transcript grows while it is copied', async () => {
    const { id } = await written();
    const file = transcriptAt(own(), id);
    const cp = originalFs.promises.cp.bind(originalFs.promises);
    vi.spyOn(originalFs.promises, 'cp').mockImplementation(async (from, to, opts) => {
      await cp(from, to, opts);
      if (from === file) fs.appendFileSync(file, LATE);
    });
    await expect(move(id)).rejects.toThrow(/changed while it was copied/);
    expectIn(id, 'default');
    expect(fs.readFileSync(file, 'utf8')).toBe(SAID + LATE);
  });

  describe('called off once it has begun', () => {
    /** The first call of `verb` in `dir` waits until the answer is called. */
    const holdAt = (dir: string, verb: string) => {
      let open = () => {};
      let reached = false;
      const gate = new Promise<void>((resolve) => (open = resolve));
      m.claude = async (at, args, cwd) => {
        if (at === dir && args[0] === verb && !reached) {
          reached = true;
          await gate;
        }
        return claude(at, args, cwd);
      };
      return { open, held: () => eventually(() => expect(reached).toBe(true)) };
    };

    it.each(['agents', 'stop', 'rm'])('stays where it is: during `%s`', async (verb) => {
      const { id, sessionId } = await written();
      const { jobId } = db.getTask(id)!;
      const { open, held } = holdAt(own(), verb);
      const moving = move(id);
      await held();
      const stay = move(id, 'default');
      open();
      expect(await moving).toEqual({ outcome: 'calledOff', on: 'default' });
      expect(await stay).toEqual({ outcome: 'there', on: 'default' });
      expectIn(id, 'default');
      // Called off before its session was to end, that runs on.
      if (verb === 'agents') expect(jobsIn(own()).get(jobId!)?.pid).toBe(1);
      await taskSessionService.start(id);
      expect(lastStart()).toMatchObject({ dir: own() });
      expect(db.getTask(id)!.sessionId).toBe(sessionId);
    });

    it('stays where it is: while its files are copied', async () => {
      const { id } = await written();
      const cp = originalFs.promises.cp.bind(originalFs.promises);
      let stay: ReturnType<typeof move> | undefined;
      vi.spyOn(originalFs.promises, 'cp').mockImplementation(async (from, to, opts) => {
        await cp(from, to, opts);
        stay ??= move(id, 'default');
      });
      expect(await move(id)).toEqual({ outcome: 'calledOff', on: 'default' });
      expect(await stay).toEqual({ outcome: 'there', on: 'default' });
      expectIn(id, 'default');
      expect(started).toHaveLength(1);
    });

    it('does not answer that it waits when a turn turns out to run', async () => {
      const { id } = await written();
      // As when Dash has just started.
      activityMonitor.unregister(id);
      const { open, held } = holdAt(own(), 'agents');
      const moving = move(id);
      await held();
      activityMonitor.ensure(id);
      activityMonitor.setBusy(id);
      const stay = move(id, 'default');
      open();
      expect(await moving).toEqual({ outcome: 'calledOff', on: 'default' });
      expect((await stay).outcome).toBe('there');
    });

    it('says that it has moved where that comes too late', async () => {
      const { id } = await written();
      const { open, held } = holdAt(work.dir, '--bg');
      const moving = move(id);
      await held();
      const stay = move(id, 'default', 'default');
      open();
      expect(await moving).toEqual({ outcome: 'there', on: work.id });
      expect(await stay).toEqual({ outcome: 'tooLate', on: work.id });
      expectIn(id, work.id);
      expect(started).toHaveLength(2);
    });

    it('goes back after it where the person, who saw it there by then, asked for that', async () => {
      const { id, sessionId } = await written();
      const { open, held } = holdAt(work.dir, '--bg');
      const moving = move(id);
      await held();
      const back = move(id, 'default', work.id);
      open();
      expect(await moving).toMatchObject({ outcome: 'there' });
      expect(await back).toEqual({ outcome: 'there', on: 'default' });
      expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
      expectIn(id, 'default');
    });

    it('does not begin to wait for a turn after that', async () => {
      const { id } = await written();
      activityMonitor.setBusy(id);
      const [first, stay] = await Promise.all([move(id), move(id, 'default')]);
      activityMonitor.setIdle(id);
      // Whatever still followed the turn's end is ahead of this in the queue.
      await new Promise((resolve) => setImmediate(resolve));
      await taskSessionService.start(id);
      expectIn(id, 'default');
      expect([first.outcome, stay.outcome]).toEqual(['calledOff', 'there']);
    });
  });

  it('is refused while a task is still to start as a copy of it, which then has it', async () => {
    const main = await written('main');
    const child = await create('b', { parentTaskId: main.id, copyConversation: true });
    await expect(move(main.id)).rejects.toThrow(
      /b is still to start as a copy of this conversation.*first message, or delete/s,
    );
    expectIn(main.id, 'default');
    await taskSessionService.start(child.id);
    expect(lastStart()).toEqual({ dir: own(), resumed: main.sessionId });
    await deleteTask(child.id, {});
    await move(main.id);
    expectIn(main.id, work.id);
  });

  it.skipIf(noModes)(
    'goes no further while the copy it left cannot be deleted',
    async () => {
      const lab = accountsService.add({ name: 'Lab', folder: path.join(root, 'lab') });
      const { id } = await written();
      const left = path.dirname(transcriptAt(own(), id));
      fs.chmodSync(left, 0o500);
      try {
        await move(id);
        await expect(move(id, lab.id)).rejects.toThrow(/couldn't delete .* Main account/);
        expect(isIn(id)).toBe(work.id);
      } finally {
        fs.chmodSync(left, 0o700);
      }
      await move(id, lab.id);
      expect([isIn(id), filesIn(own(), id), filesIn(work.dir, id)]).toEqual([lab.id, [], []]);
    },
    30_000,
  );

  it('writes over nothing the other account has of it', async () => {
    const { id, sessionId } = await written();
    const { jobId } = db.getTask(id)!;
    const theirs = path.join(work.dir, 'projects', 'elsewhere', `${sessionId}.jsonl`);
    fs.mkdirSync(path.dirname(theirs), { recursive: true });
    fs.writeFileSync(theirs, 'theirs');
    await expect(move(id)).rejects.toThrow(/Work already has files of this conversation/);
    expect(fs.readFileSync(theirs, 'utf8')).toBe('theirs');
    expect(db.getTask(id)).toMatchObject({ jobId, sessionHome: 'default' });
    expect(jobsIn(own()).get(jobId!)?.pid).toBe(1);
  });

  it.each([
    ['its own', () => own()],
    ['the other', () => work.dir],
  ])("is refused, the session running on, while %s account's folder is away", async (_, which) => {
    const { id } = await written();
    const { jobId } = db.getTask(id)!;
    await takeAway(which());
    try {
      await expect(move(id)).rejects.toThrow(/can't read/);
    } finally {
      await bringBack(which());
    }
    expect(jobsIn(own()).get(jobId!)?.pid).toBe(1);
    expectIn(id, 'default');
  });

  describe('that Dash ended in the middle of', () => {
    const cutShort = async (isThere: boolean) => {
      const { id, sessionId } = await written();
      await taskSessionService.restart(id);
      const from = path.join(homeOf(id).projectDir(db.getTask(id)!.path), `${sessionId}.jsonl`);
      const to = path.join(work.dir, path.relative(own(), from));
      fs.cpSync(path.dirname(from), path.dirname(to), { recursive: true });
      // Half of it: what counts is not how much is there.
      if (!isThere) fs.writeFileSync(to, SAID.slice(0, 9));
      const [transcript, spare] = isThere ? [to, from] : [from, to];
      const home = isThere ? work.id : 'default';
      db.placeConversation(id, { home, sessionId, transcript, spare });
      return { id, sessionId };
    };
    it.each([
      ['before it was there', false],
      ['once it was there', true],
    ])('%s, goes on where it is on record, and nowhere else', async (_, isThere) => {
      const { id, sessionId } = await cutShort(isThere);
      const [account, dir] = isThere ? [work.id, work.dir] : ['default', own()];
      await taskSessionService.start(id);
      expect(lastStart()).toEqual({ dir, resumed: sessionId });
      expectIn(id, account);
      // Done with: it can move again.
      const other = isThere ? 'default' : work.id;
      await move(id, other);
      expectIn(id, other);
    });

    it.skipIf(noModes)('leaves the only copy alone', async () => {
      const { id, sessionId } = await cutShort(false);
      fs.rmSync(path.join(homeOf(id).projectDir(db.getTask(id)!.path), `${sessionId}.jsonl`));
      await taskSessionService.start(id);
      expect(filesIn(work.dir, id)).toEqual(WHOLE(id));
    });
  });

  it.skipIf(noModes)(
    'deletes what it leaves at a later start where it cannot now',
    async () => {
      const { id } = await written();
      const left = homeOf(id).projectDir(db.getTask(id)!.path);
      fs.chmodSync(left, 0o500);
      try {
        await move(id);
      } finally {
        fs.chmodSync(left, 0o700);
      }
      expect(isIn(id)).toBe(work.id);
      expect(filesIn(own(), id)).toEqual(WHOLE(id));
      await taskSessionService.start(id);
      expectIn(id, work.id);
    },
    20_000,
  );

  describe('while a turn runs', () => {
    const midTurn = async () => {
      const task = await written();
      activityMonitor.setBusy(task.id);
      expect(await move(task.id)).toEqual({ outcome: 'waits', on: 'default' });
      expect(started).toHaveLength(1);
      expect(jobsIn(own()).size).toBe(1);
      return task;
    };

    it('waits for its end', async () => {
      const { id, sessionId } = await midTurn();
      activityMonitor.setIdle(id);
      await eventually(() => expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId }));
      await eventually(() =>
        expect(telemetryService.capture).toHaveBeenCalledWith('task_account_switched', {
          after_turn: true,
        }),
      );
      expectIn(id, work.id);
    });

    it('is called off by asking for the account it is on', async () => {
      const { id } = await midTurn();
      expect(await move(id, 'default')).toEqual({ outcome: 'there', on: 'default' });
      activityMonitor.setIdle(id);
      await taskSessionService.start(id);
      expect(started).toHaveLength(1);
      expectIn(id, 'default');
    });

    it('tells the person of one that fails then', async () => {
      const { id } = await midTurn();
      failing('--bg', work.dir, new Error('boom'));
      activityMonitor.setIdle(id);
      await eventually(() =>
        expect(broadcast).toHaveBeenCalledWith(
          'app:toast',
          expect.objectContaining({ title: "a's conversation was not moved" }),
        ),
      );
      expectIn(id, 'default');
    });

    it('leaves a turn alone that begins in the last moment', async () => {
      const { id } = await written();
      const { jobId } = db.getTask(id)!;
      m.claude = (dir, args, cwd) => {
        if (args[0] === 'agents' && dir === own()) activityMonitor.setBusy(id);
        return claude(dir, args, cwd);
      };
      expect(await move(id)).toEqual({ outcome: 'waits', on: 'default' });
      expect(jobsIn(own()).get(jobId!)?.pid).toBe(1);
      await move(id, 'default');
    });
  });

  describe('where Claude Code asks first, in the terminal', () => {
    /** Moved, the question on screen: no hook has run. */
    const asking = async () => {
      const task = await written();
      await move(task.id);
      const job = jobsIn(work.dir).get(db.getTask(task.id)!.jobId!)!;
      job.status = 'waiting';
      await eventually(async () => {
        await supervisorService.refresh('test');
        expect(activityMonitor.isWaiting(task.id)).toBe(true);
      });
      return { ...task, job };
    };

    it('starts nothing more, and can go back while it asks', async () => {
      const { id, sessionId } = await asking();
      await taskSessionService.start(id);
      expect(started).toHaveLength(2);
      expect(await move(id, 'default')).toEqual({ outcome: 'there', on: 'default' });
      expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
      expectIn(id, 'default');
    });

    it('can go back after "exit"', async () => {
      const { id, sessionId, job } = await asking();
      delete job.pid;
      await supervisorService.refresh('test');
      expect(started).toHaveLength(2);
      await move(id, 'default');
      expect(lastStart()).toEqual({ dir: own(), resumed: sessionId });
      expectIn(id, 'default');
    });

    it('goes on in the copy the person asks for there, and takes that one back', async () => {
      const { id, job } = await asking();
      job.status = 'idle';
      goesOnIn(id, 'cccc3333-s');
      await supervisorService.refresh('test');
      expect(db.getTask(id)).toMatchObject({ sessionId: 'cccc3333-s', sessionHome: work.id });
      await move(id, 'default');
      expect(lastStart()).toEqual({ dir: own(), resumed: 'cccc3333-s' });
      expect(filesIn(own(), id)).toEqual(['cccc3333-s.jsonl']);
    });

    it('has no `/rc` typed into it, whose Enter would answer', async () => {
      const { id } = await written();
      await move(id);
      await taskSessionService.disableRemoteControl(id);
      const write = vi.spyOn(ptyRegistry, 'write').mockReturnValue();
      vi.spyOn(ptyRegistry, 'has').mockReturnValue(true);
      await expect(taskSessionService.enableRemoteControl(id)).rejects.toThrow(
        /Answer what Claude asks/,
      );
      expect(write).not.toHaveBeenCalled();
    });
  });

  it("asks for trust in the other account's folder, the conversation there by then", async () => {
    const { id, sessionId } = await written();
    const { path: folder } = db.getTask(id)!;
    const said = `Workspace not trusted. Run \`claude\` in ${folder} once and accept the trust prompt`;
    m.claude = (dir, args, cwd) =>
      args[0] === '--bg' && dir === work.dir ? said : claude(dir, args, cwd);
    await move(id);
    expectIn(id, work.id);
    expect(taskSessionService.untrustedRoot(id)).toBe(folder);
    m.claude = claude;
    await taskSessionService.start(id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: sessionId });
  });

  it('keeps both accounts in Dash meanwhile', async () => {
    const { id } = await written();
    const { id: spare } = accountsService.add({ name: 'Lab', folder: path.join(root, 'lab') });
    await move(id, spare);
    const open = holdStarts();
    const moving = move(id);
    await eventually(() => expect(isIn(id)).toBe(work.id));
    for (const account of [spare, work.id]) {
      expect(() => removeAccount(account)).toThrow(/"a" is starting on/);
    }
    open();
    await moving;
    removeAccount(spare);
  });

  it('is only a choice where there is none yet, and refused for an archived task', async () => {
    const task = await running('a');
    await move(task.id);
    expect(lastStart()).toEqual({ dir: work.dir, resumed: null });
    const { id } = await written('b');
    db.archiveTask(id);
    await expect(move(id)).rejects.toThrow(/Restore the task first/);
  });

  it("is refused for a copy still to be made of the main task's", async () => {
    const main = await written('main');
    const task = await create('b', { parentTaskId: main.id, copyConversation: true });
    await expect(move(task.id)).rejects.toThrow(/Write to it once, then move it/);
  });

  describe("of a main task's", () => {
    it('takes along those under it that inherit from it, at their next start', async () => {
      const main = await written('main');
      const [follows, chose] = [
        await running('b', { parentTaskId: main.id }),
        await running('c', { parentTaskId: main.id, account: 'default' }),
      ];
      const talks = await written('d', { parentTaskId: main.id });
      const starts = started.length;
      await move(main.id);
      expect(started).toHaveLength(starts + 1);
      expect([follows, chose, talks].map((t) => startHomeOf(t.id).id)).toEqual([
        work.id,
        'default',
        'default',
      ]);
    });

    it('leaves what it chose for those under it', async () => {
      const lab = accountsService.add({ name: 'Lab', folder: path.join(root, 'lab') });
      const main = await written('main');
      const under = await create('b', { parentTaskId: main.id });
      await chooseAccount(at(main.id), lab.id);
      await move(main.id);
      expect(isIn(main.id)).toBe(work.id);
      expect(startHomeOf(under.id).id).toBe(lab.id);
    });
  });
});

describe("a copy of the main task's conversation", () => {
  it("is refused on another account than the main task's, and made on its own", async () => {
    const main = await create('main');
    await taskSessionService.start(main.id);
    say(main.id);
    const copy = { parentTaskId: main.id, copyConversation: true };
    await expect(create('b', { ...copy, account: work.id })).rejects.toThrow(
      /is on Main account, so only a task on that account/,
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
  expect(await taskSessionService.start(task.id)).toMatchObject({ needsTrust: task.path });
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
  await memoryWatcher.sync([]);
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
