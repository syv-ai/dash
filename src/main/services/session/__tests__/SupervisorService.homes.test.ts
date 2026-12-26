import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import type { SupervisorSession } from '@shared/supervisor';

/* Two config folders, each with a supervisor of its own: `claude` here answers by the folder in its env. */

type Row = { id: string; cwd: string; kind: string; pid?: number; state?: string };
const claude = vi.hoisted(() => ({
  /** The jobs each folder lists; Dash's own is ''. */
  jobs: new Map<string, unknown[]>(),
  calls: [] as { dir: string; args: string }[],
  /** Folders whose supervisor answers nothing. */
  broken: new Set<string>(),
}));
vi.mock('@main/utils/cliExec', () => ({
  execCli: async (_file: string, args: string[], opts: { env: Record<string, string> }) => {
    const dir = opts.env.CLAUDE_CONFIG_DIR ?? '';
    claude.calls.push({ dir, args: args.join(' ') });
    if (claude.broken.has(dir)) throw new Error('EACCES');
    const rows = (claude.jobs.get(dir) ?? []) as Row[];
    if (args[0] === 'stop') {
      claude.jobs.set(
        dir,
        rows.map((r) => (r.id === args[1] ? { ...r, pid: undefined, state: 'stopped' } : r)),
      );
    }
    if (args[0] === '--bg') {
      claude.jobs.set(dir, [...rows, { id: 'aaaa1111', cwd: '/wt', kind: 'background', pid: 9 }]);
      return { stdout: 'backgrounded · aaaa1111 · t\n', stderr: '' };
    }
    return { stdout: args[0] === 'agents' ? JSON.stringify(rows) : '', stderr: '' };
  },
}));
vi.mock('electron', () => ({
  app: { on: vi.fn(), removeListener: vi.fn() },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
}));

type Account = import('@shared/accounts').Account;
type TaskRow = { id: string; path: string; jobId: string; shelved: boolean };
const world = vi.hoisted(() => ({
  tasks: [] as TaskRow[],
  accounts: [] as Account[],
  /** The tasks in the second account. */
  second: new Set<string>(),
}));
const inAccount = (task: TaskRow) => ({
  ...task,
  sessionHome: world.second.has(task.id) ? 'second' : 'default',
});
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getAccounts: () => world.accounts,
    getTasksWithSessions: () => world.tasks.map(inAccount),
    getTask: (id: string) => world.tasks.filter((t) => t.id === id).map(inAccount)[0],
    getTaskSessions: () => [],
    getTaskRemoteControl: () => null,
    getRemoteControlChoices: () => new Map(),
    setTaskRemoteControl: () => {},
    setTaskSession: () => {},
    setTaskSessionId: () => false,
    noteTaskSession: () => {},
  },
}));
const activity = vi.hoisted(() => ({ states: new Map<string, string>() }));
vi.mock('../ActivityMonitor', () => ({
  activityMonitor: {
    applySupervisor: (taskId: string, reading: { state: string }) =>
      activity.states.set(taskId, reading.state),
    unregister: (taskId: string) => activity.states.delete(taskId),
  },
}));

import { DEFAULT_HOME, type ClaudeHome } from '@main/services/claude';
import { POLL_FOCUSED_MS } from '../SupervisorService';

// Windows runs `claude` through cmd.exe, which no test here is about.
pinPlatform('linux');

let root: string;
let accounts: typeof import('@main/services/claude').accountsService;
let second: ClaudeHome;
let service: typeof import('../SupervisorService').supervisorService;
let remote: typeof import('../RemoteControlService').remoteControlService;

const running = (id: string, cwd = '/wt'): Row => ({ id, cwd, kind: 'background', pid: 1 });
const task = (id: string, jobId: string, shelved = false): TaskRow => ({
  id,
  path: path.join(root, id),
  jobId,
  shelved,
});
const listings = (home: ClaudeHome) =>
  claude.calls.filter((c) => c.dir === (home.dir ?? '') && c.args === 'agents --json --all').length;
const named = (rows: readonly SupervisorSession[]) => rows.map((r) => [r.home, r.id]);

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-homes-'));
  // Dash's own home is `~/.claude`, which no test may read.
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  world.accounts = [
    { id: 'default', name: 'Default', configDir: null },
    { id: 'second', name: 'Work', configDir: path.join(root, 'second') },
  ];
  world.tasks = [];
  world.second.clear();
  claude.jobs.clear();
  claude.calls.length = 0;
  claude.broken.clear();
  activity.states.clear();
  vi.resetModules();
  ({ accountsService: accounts } = await import('@main/services/claude'));
  accounts.start();
  second = accounts.home('second')!;
  ({ supervisorService: service } = await import('../SupervisorService'));
  ({ remoteControlService: remote } = await import('../RemoteControlService'));
});
afterEach(async () => {
  service.stopPolling();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await removeDir(root);
});

it('lists each home by its own supervisor, and says of every row whose it is', async () => {
  claude.jobs.set('', [running('aaaa1111')]);
  claude.jobs.set(second.dir!, [running('bbbb2222')]);
  const heard: unknown[] = [];
  service.on('sessions', (rows: SupervisorSession[]) => heard.push(named(rows)));
  expect(named(await service.refresh('test'))).toEqual([
    ['default', 'aaaa1111'],
    [second.id, 'bbbb2222'],
  ]);
  expect(heard.at(-1)).toEqual([
    ['default', 'aaaa1111'],
    [second.id, 'bbbb2222'],
  ]);
  expect(named(await service.listAll())).toHaveLength(2);
});

it('takes one id in both homes for two jobs: stopping one leaves the other', async () => {
  world.tasks = [task('t1', 'aaaa1111'), task('t2', 'aaaa1111')];
  world.second.add('t2');
  for (const dir of ['', second.dir!]) claude.jobs.set(dir, [running('aaaa1111')]);
  await service.refresh('test');
  expect(Object.fromEntries(activity.states)).toEqual({ t1: 'idle', t2: 'idle' });

  await service.stop({ home: second, id: 'aaaa1111' });
  await service.refresh('test');
  expect(claude.calls.filter((c) => c.args === 'stop aaaa1111').map((c) => c.dir)).toEqual([
    second.dir,
  ]);
  expect(service.mayRun({ home: DEFAULT_HOME, id: 'aaaa1111' })).toBe(true);
  expect(service.mayRun({ home: second, id: 'aaaa1111' })).toBe(false);
  expect(Object.fromEntries(activity.states)).toEqual({ t1: 'idle', t2: 'stopped' });
});

it("dispatches into the home it is given, over a folder the caller's env names", async () => {
  const env = { CLAUDE_CONFIG_DIR: '/elsewhere' };
  const { jobId } = await service.dispatch({ home: second, cwd: '/wt', name: 't', env });
  expect(jobId).toBe('aaaa1111');
  expect(new Set(claude.calls.map((c) => c.dir))).toEqual(new Set([second.dir]));
});

it("keeps a task's remote control through the other home's listings", async () => {
  world.tasks = [task('t1', 'aaaa1111'), task('t2', 'aaaa1111')];
  world.second.add('t2');
  for (const dir of ['', second.dir!]) claude.jobs.set(dir, [running('aaaa1111')]);
  const job = path.join(second.jobsDir(), 'aaaa1111');
  fs.mkdirSync(job, { recursive: true });
  fs.writeFileSync(path.join(job, 'state.json'), '{"bridgeSessionId":"cse_01Abc"}');
  // Up for longer than a new process gets to say whether it connected.
  const startedAt = Date.now() - 10 * 60_000;
  fs.mkdirSync(path.join(second.configDir(), 'sessions'));
  fs.writeFileSync(
    path.join(second.configDir(), 'sessions', '1.json'),
    JSON.stringify({ pid: process.pid, jobId: 'aaaa1111', sessionId: 's', startedAt }),
  );
  const link = { t2: { url: 'https://claude.ai/code/session_01Abc' } };
  await service.refresh('test');
  expect(remote.getAllStates()).toEqual(link);
  // A stop in Dash's own home lists only that one again.
  const before = listings(second);
  await service.stop({ home: DEFAULT_HOME, id: 'aaaa1111' });
  await vi.waitFor(() => expect(activity.states.get('t1')).toBe('stopped'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(listings(second)).toBe(before);
  expect(remote.getAllStates()).toEqual(link);
});

it('goes on listing a second home only while a task or a session outside Dash is in it', async () => {
  vi.useFakeTimers();
  const passes = (n: number) => vi.advanceTimersByTimeAsync(n * POLL_FOCUSED_MS);
  world.tasks = [task('t2', 'bbbb2222', true)];
  world.second.add('t2');
  claude.jobs.set(second.dir!, [{ ...running('bbbb2222'), pid: undefined, state: 'stopped' }]);
  service.startPolling();
  await passes(3);
  // Once, to know what is there: an archived task's job is nobody's to follow.
  expect([listings(DEFAULT_HOME), listings(second)]).toEqual([4, 1]);
  expect(service.hasListed()).toBe(true);

  // Restored.
  world.tasks = [task('t2', 'bbbb2222')];
  await passes(3);
  expect(listings(second)).toBeGreaterThanOrEqual(3);

  // Archived again, with a session of the person's own there.
  world.tasks = [task('t2', 'bbbb2222', true)];
  claude.jobs.set(second.dir!, [running('cccc3333')]);
  await passes(2);
  const before = listings(second);
  await passes(2);
  expect(listings(second)).toBe(before + 2);

  claude.jobs.set(second.dir!, []);
  await passes(2);
  const after = listings(second);
  await passes(3);
  expect(listings(second)).toBe(after);
});

it('answers for its own home while another never tells its sessions, and says that one is missing', async () => {
  claude.jobs.set('', [running('aaaa1111')]);
  claude.broken.add(second.dir!);
  expect(service.hasListed()).toBe(false);
  await service.refresh('test');
  expect([service.hasListed(), service.unlistedHomes()]).toEqual([true, 1]);
  expect(named(service.getSessions())).toEqual([['default', 'aaaa1111']]);
  await expect(service.listAll()).rejects.toThrow(/sessions of the account Work/);

  claude.broken.clear();
  await service.refresh('test');
  expect([service.hasListed(), service.unlistedHomes()]).toEqual([true, 0]);
});

it("takes a removed account's sessions out of the list at once", async () => {
  claude.jobs.set('', [running('aaaa1111')]);
  claude.jobs.set(second.dir!, [running('cccc3333')]);
  await service.refresh('test');
  const heard: unknown[] = [];
  service.on('sessions', (rows: SupervisorSession[]) => heard.push(named(rows)));
  world.accounts = world.accounts.slice(0, 1);
  accounts.start();
  // Nothing changed in the listing that is left.
  await service.refresh('test');
  expect(heard).toEqual([[['default', 'aaaa1111']]]);
});

it('says nothing of its own home before that has answered', async () => {
  claude.broken.add('');
  await service.refresh('test');
  expect(service.hasListed()).toBe(false);
});

it('leaves a home Dash no longer has, one with a session outside Dash too', async () => {
  vi.useFakeTimers();
  claude.jobs.set(second.dir!, [running('cccc3333')]);
  fs.mkdirSync(second.jobsDir(), { recursive: true });
  service.startPolling();
  await vi.advanceTimersByTimeAsync(2 * POLL_FOCUSED_MS);
  world.accounts = world.accounts.slice(0, 1);
  accounts.start();
  await vi.advanceTimersByTimeAsync(POLL_FOCUSED_MS);
  const before = listings(second);
  await vi.advanceTimersByTimeAsync(4 * POLL_FOCUSED_MS);
  expect(listings(second)).toBe(before);
  expect(named(service.getSessions())).toEqual([]);
  // Its jobs folder is watched no more either.
  vi.useRealTimers();
  fs.mkdirSync(path.join(second.jobsDir(), 'dddd4444'));
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(listings(second)).toBe(before);
});

it('hears of a session started in a home left alone, whose jobs folder came later', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  service.startPolling();
  await vi.advanceTimersByTimeAsync(3 * POLL_FOCUSED_MS);
  expect(listings(second)).toBe(1);

  claude.jobs.set(second.dir!, [running('cccc3333')]);
  fs.mkdirSync(path.join(second.jobsDir(), 'cccc3333'), { recursive: true });
  await vi.advanceTimersByTimeAsync(POLL_FOCUSED_MS);
  expect(named(service.getSessions())).toEqual([[second.id, 'cccc3333']]);

  // Gone again: only the watch goes on, and hears of the next.
  claude.jobs.set(second.dir!, []);
  await vi.advanceTimersByTimeAsync(2 * POLL_FOCUSED_MS);
  const before = listings(second);
  await vi.advanceTimersByTimeAsync(2 * POLL_FOCUSED_MS);
  expect(listings(second)).toBe(before);
  claude.jobs.set(second.dir!, [running('dddd4444')]);
  vi.useRealTimers();
  // The watch began a moment ago in real time, and macOS tells of nothing
  // until its stream runs: jobs go on coming until one is heard.
  let made = 0;
  await vi.waitFor(
    () => {
      fs.mkdirSync(path.join(second.jobsDir(), `dddd${made++}`));
      expect(named(service.getSessions())).toEqual([[second.id, 'dddd4444']]);
    },
    { timeout: 4_000, interval: 100 },
  );
});
