import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { emptyHomeFolder } from './helpers/emptyHomeFolder';

// The service runs the CLI through execCli; each test queues responses per
// invocation.
type Call = { args: string[]; opts: Record<string, unknown> };
const calls: Call[] = [];
let responses: Array<{ stdout?: string; stderr?: string; error?: Error; hold?: Promise<void> }> =
  [];

vi.mock('@main/utils/cliExec', () => {
  // Same shape as execCli: resolves { stdout, stderr }, rejects with the
  // error carrying stdout/stderr.
  const execCli = (_file: string, args: string[], opts: Record<string, unknown>) => {
    calls.push({ args, opts });
    // An unqueued listing reads as "no sessions", not as unparseable output.
    const r = responses.shift() ?? { stdout: args[0] === 'agents' ? '[]' : '' };
    if (r.error) {
      const e = r.error as Error & { stdout?: string; stderr?: string };
      e.stdout = r.stdout ?? '';
      e.stderr = r.stderr ?? '';
      return Promise.reject(e);
    }
    const answer = { stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
    return r.hold ? r.hold.then(() => answer) : Promise.resolve(answer);
  };
  return { execCli };
});
const drift = vi.hoisted(() => ({ reportFindings: vi.fn() }));
vi.mock('@main/claudeContract/driftReporter', () => drift);
vi.mock('electron', () => ({ app: { on: vi.fn(), removeListener: vi.fn() }, powerMonitor: {} }));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
}));
/** The task rows the reconcile reads, as getTasksWithSessions returns them. */
const taskRows = vi.hoisted(() => [] as Array<{ id: string; jobId: string; shelved: boolean }>);
const db = vi.hoisted(() => ({ setTaskSessionId: vi.fn(), noteTaskSession: vi.fn() }));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getTasksWithSessions: () => taskRows,
    getTask: () => undefined,
    getOwedCopy: () => null,
    getTaskRemoteControl: () => null,
    getRemoteControlChoices: () => new Map(),
    setTaskRemoteControl: () => {},
    ...db,
  },
}));
const activity = vi.hoisted(() => ({ applySupervisor: vi.fn(), unregister: vi.fn() }));
vi.mock('../ActivityMonitor', () => ({ activityMonitor: activity }));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { supervisorService, DispatchError } from '../SupervisorService';
import { remoteControlService } from '../RemoteControlService';
import { RESOLVE_SESSION_BUDGET_MS } from '../cliTimeouts';
import { DEFAULT_HOME } from '@main/services/claude';

pinPlatform('linux');

const job = (id: string) => ({ home: DEFAULT_HOME, id });
const listing = (rows: unknown[]) => ({ stdout: JSON.stringify(rows) });

emptyHomeFolder();

beforeEach(() => {
  calls.length = 0;
  responses = [];
  taskRows.length = 0;
  activity.applySupervisor.mockClear();
});

// dispatch() and the lifecycle verbs fire a background refresh() and don't
// wait for it. Join it here so it can't run on into the next test and shift a
// response off that test's queue. refresh() coalesces, so this returns the
// in-flight promise when there is one rather than starting another listing.
afterEach(async () => {
  await supervisorService.refresh('test-drain');
});

describe('SupervisorService.dispatch', () => {
  it('runs claude --bg in the cwd and resolves the job + session id from the listing', async () => {
    responses = [
      { stdout: 'backgrounded · 5ebbd6cc · my task\n\n  claude attach 5ebbd6cc\n' },
      listing([
        { id: '5ebbd6cc', sessionId: '5ebbd6cc-1111', cwd: '/wt', kind: 'background', pid: 1 },
      ]),
      listing([]), // refresh('dispatch') fired in the background
    ];
    const result = await supervisorService.dispatch({
      home: DEFAULT_HOME,
      cwd: '/wt',
      name: 'my task',
      permissionMode: 'acceptEdits',
      env: { PATH: '/bin' },
    });
    expect(result).toEqual({ jobId: '5ebbd6cc', sessionId: '5ebbd6cc-1111' });
    expect(calls[0]!.args).toEqual([
      '--bg',
      '--name',
      'my task',
      '--permission-mode',
      'acceptEdits',
    ]);
    expect(calls[0]!.opts.cwd).toBe('/wt');
    expect(calls[0]!.opts.env).toEqual({ PATH: '/bin' });
    expect(calls[1]!.args).toEqual(['agents', '--json', '--all', '--cwd', '/wt']);
  });

  it('throws a DispatchError when no job id was printed', async () => {
    responses = [{ stdout: '', stderr: "Couldn't start a background session: no such dir" }];
    await expect(
      supervisorService.dispatch({ home: DEFAULT_HOME, cwd: '/gone', name: 't', env: {} }),
    ).rejects.toBeInstanceOf(DispatchError);
  });

  it('treats a non-zero exit that still printed the job line as dispatched', async () => {
    responses = [
      { error: new Error('exit 1'), stdout: 'backgrounded · deadbeef · t\n' },
      listing([]),
      listing([]),
      listing([]),
      listing([]),
      listing([]),
    ];
    const result = await supervisorService.dispatch({
      home: DEFAULT_HOME,
      cwd: '/wt',
      name: 't',
      env: {},
    });
    expect(result).toEqual({ jobId: 'deadbeef', sessionId: null });
  }, 10_000);

  it('retries the listing until the fresh row shows its session id', async () => {
    responses = [
      { stdout: 'backgrounded · cafebabe · t\n' },
      listing([]),
      listing([
        { id: 'cafebabe', sessionId: 'cafebabe-2', cwd: '/wt', kind: 'background', pid: 1 },
      ]),
      listing([]),
    ];
    const result = await supervisorService.dispatch({
      home: DEFAULT_HOME,
      cwd: '/wt',
      name: 't',
      env: {},
    });
    expect(result).toEqual({ jobId: 'cafebabe', sessionId: 'cafebabe-2' });
  });
});

describe('SupervisorService verbs', () => {
  it('find reads the job from the full listing', async () => {
    responses = [listing([{ id: 'a1', cwd: '/x', kind: 'background', startedAt: 1, pid: 2 }])];
    expect(await supervisorService.find(job('a1'))).toMatchObject({
      id: 'a1',
      home: 'default',
      pid: 2,
    });
    expect(calls[0]!.args).toEqual(['agents', '--json', '--all']);
  });

  it('listAll tells no jobs from an answer that is no listing', async () => {
    responses = [listing([]), { stdout: 'Update available' }];
    await expect(supervisorService.listAll()).resolves.toEqual([]);
    expect(calls[0]!.args).toEqual(['agents', '--json', '--all']);
    await expect(supervisorService.listAll()).rejects.toThrow('no listing');
  });

  it('stop / respawn / rm shell out with the job id', async () => {
    responses = [{}, listing([]), {}, listing([]), {}, listing([])];
    await supervisorService.stop(job('a1'));
    await supervisorService.respawn(job('a1'));
    await supervisorService.remove(job('a1'));
    const verbs = calls.map((c) => c.args.slice(0, 2).join(' '));
    expect(verbs).toContain('stop a1');
    expect(verbs).toContain('respawn a1');
    expect(verbs).toContain('rm a1');
  });

  it('logs prints the raw terminal output of the job', async () => {
    responses = [{ stdout: '\x1b[2J\x1b[Hhello' }];
    expect(await supervisorService.logs(job('a1'))).toBe('\x1b[2J\x1b[Hhello');
    expect(calls[0]!.args).toEqual(['logs', 'a1']);
  });

  it('logs keeps what was printed when the command times out', async () => {
    const timeout = Object.assign(new Error('timed out'), { killed: true });
    responses = [{ error: timeout, stdout: 'partial' }];
    expect(await supervisorService.logs(job('a1'))).toBe('partial');
  });

  it.each(["No session matching 'a1'", 'No such job: a1'])(
    'remove tolerates an already-removed job: %s',
    async (stderr) => {
      responses = [{ error: new Error('exit 1'), stderr }, listing([])];
      await expect(supervisorService.remove(job('a1'))).resolves.toBeUndefined();
    },
  );

  it('remove fails when the job may still be there', async () => {
    responses = [{ error: new Error('exit 1'), stderr: "Couldn't reach the supervisor" }];
    await expect(supervisorService.remove(job('a1'))).rejects.toThrow('exit 1');
  });
});

describe('SupervisorService.refresh', () => {
  it('has listed once a listing answers, and keeps its rows when a later one is no listing', async () => {
    vi.resetModules();
    const { supervisorService: fresh } = await import('../SupervisorService');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    responses = [{ stdout: 'Update available!' }];
    await fresh.refresh('test');
    expect(fresh.hasListed()).toBe(false);
    expect(fresh.mayRun(job('a'))).toBe(true);
    expect(fresh.mayRun(null)).toBe(false);

    responses = [listing([{ id: 'a', cwd: '/x', kind: 'background', startedAt: 1, pid: 2 }])];
    await fresh.refresh('test');
    expect(fresh.hasListed()).toBe(true);
    expect(fresh.mayRun(job('a'))).toBe(true);
    expect(fresh.mayRun(job('b'))).toBe(false);
    taskRows.push({ id: 't', jobId: 'a', shelved: false });
    activity.applySupervisor.mockClear();
    responses = [{ stdout: 'Update available!' }];
    await fresh.refresh('test');
    expect(fresh.getSessions().map((r) => r.id)).toEqual(['a']);
    // Nor is the task told its session is gone.
    expect(activity.applySupervisor).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('tells listeners only when the rows changed', async () => {
    const heard: unknown[] = [];
    const onSessions = (rows: unknown) => heard.push(rows);
    supervisorService.on('sessions', onSessions);
    try {
      const a = [{ id: 'r1', sessionId: 'r1-s', cwd: '/wt', kind: 'background', state: 'working' }];
      const b = [{ ...a[0], state: 'done' }];
      responses = [listing(a), listing(a), listing(b)];
      await supervisorService.refresh('test');
      await supervisorService.refresh('test');
      await supervisorService.refresh('test');
      expect(heard.map((rows) => (rows as { state: string }[])[0]!.state)).toEqual([
        'working',
        'done',
      ]);
    } finally {
      supervisorService.removeListener('sessions', onSessions);
    }
  });
});

describe('a listing', () => {
  it("records a job's session as its task's, for one whose hooks Dash missed", async () => {
    taskRows.push({ id: 't9', jobId: 'j9', shelved: false });
    responses = [
      listing([{ id: 'j9', sessionId: 'j9-while-closed', cwd: '/wt', kind: 'background', pid: 1 }]),
    ];
    await supervisorService.refresh('timer');
    expect(db.noteTaskSession).toHaveBeenCalledWith('t9', 'j9-while-closed', undefined);
  });
});

describe("a listing's remote control", () => {
  let configDir: string;
  const writeState = (jobId: string, state: object) => {
    fs.mkdirSync(path.join(configDir, 'jobs', jobId), { recursive: true });
    fs.writeFileSync(path.join(configDir, 'jobs', jobId, 'state.json'), JSON.stringify(state));
  };
  const row = (extra: object = {}) => ({
    id: 'j1',
    sessionId: 'j1-s',
    cwd: '/wt',
    kind: 'background',
    pid: 1,
    ...extra,
  });

  beforeEach(() => {
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-supervisor-'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', configDir);
    taskRows.push({ id: 't1', jobId: 'j1', shelved: false });
    // Up for longer than a new process gets to say whether it connected.
    const startedAt = Date.now() - 10 * 60_000;
    fs.mkdirSync(path.join(configDir, 'sessions'));
    fs.writeFileSync(
      path.join(configDir, 'sessions', 'j1.json'),
      JSON.stringify({ pid: process.pid, jobId: 'j1', sessionId: 'j1-s', startedAt }),
    );
  });
  afterEach(async () => {
    responses = [listing([])];
    await supervisorService.refresh('test-reset');
    vi.unstubAllEnvs();
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  it("is on for a running job whose state names a bridge, at the bridge's claude.ai link", async () => {
    writeState('j1', { bridgeSessionId: 'cse_01Abc' });
    responses = [listing([row()])];
    await supervisorService.refresh('timer');
    expect(remoteControlService.getAllStates()).toEqual({
      t1: { url: 'https://claude.ai/code/session_01Abc' },
    });
  });

  it('is off for a stopped job, which keeps its bridge in its state', async () => {
    writeState('j1', { bridgeSessionId: 'cse_01Abc' });
    responses = [listing([row({ pid: undefined, state: 'stopped' })])];
    await supervisorService.refresh('timer');
    expect(remoteControlService.getAllStates()).toEqual({});
  });

  it('goes off when the bridge is disconnected', async () => {
    writeState('j1', { bridgeSessionId: 'cse_01Abc' });
    responses = [listing([row()])];
    await supervisorService.refresh('timer');
    writeState('j1', {});
    responses = [listing([row()])];
    await supervisorService.refresh('timer');
    expect(remoteControlService.getAllStates()).toEqual({});
  });
});

describe('a listing that began before a lifecycle verb', () => {
  function held() {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    return { hold, release };
  }
  const readingsOf = (taskId: string) =>
    activity.applySupervisor.mock.calls
      .filter(([id]) => id === taskId)
      .map(([, reading]) => (reading as { state: string }).state);

  it('a job dispatched after the listing began is not marked stopped', async () => {
    const listingFromBefore = held();
    responses = [{ ...listing([]), hold: listingFromBefore.hold }];
    const stale = supervisorService.refresh('timer');
    const row = { id: 'abcd1234', sessionId: 'abcd1234-s', cwd: '/wt', kind: 'background', pid: 1 };
    responses.push({ stdout: 'backgrounded · abcd1234 · t\n' }, listing([row]), listing([row]));
    await supervisorService.dispatch({ home: DEFAULT_HOME, cwd: '/wt', name: 't', env: {} });
    // The session start records the job on the task row once the dispatch returns.
    taskRows.push({ id: 't1', jobId: 'abcd1234', shelved: false });
    listingFromBefore.release();
    await stale;
    expect(readingsOf('t1')).not.toContain('stopped');
    // A listing from after the dispatch speaks for the job.
    await vi.waitFor(() => expect(readingsOf('t1')).toEqual(['idle']));
  });

  it.each([
    ['ends during the lookup', true],
    ['outlasts the lookup', false],
  ])('a fresh job is not marked stopped by a listing without its row that %s', async (_, first) => {
    const lookup = held();
    const rowless = held();
    const row = { id: 'abcd1234', sessionId: 'abcd1234-s', cwd: '/wt', kind: 'background', pid: 1 };
    responses = [
      { stdout: 'backgrounded · abcd1234 · t\n' },
      { ...listing([row]), hold: lookup.hold },
      { ...listing([]), hold: rowless.hold },
      listing([row]),
    ];
    // As a session start does: on the task row before the lookup.
    const created = (jobId: string) => void taskRows.push({ id: 't1', jobId, shelved: false });
    const dispatched = supervisorService.dispatch(
      { home: DEFAULT_HOME, cwd: '/wt', name: 't', env: {} },
      { created },
    );
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    const during = supervisorService.refresh('jobs-watch');
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    const ends = [() => (rowless.release(), during), () => (lookup.release(), dispatched)];
    for (const end of first ? ends : ends.reverse()) await end();
    await vi.waitFor(() => expect(readingsOf('t1')).toEqual(['idle']));
  });

  it('a job stopped after the listing began is not read as running', async () => {
    taskRows.push({ id: 't1', jobId: 'abcd1234', shelved: false });
    const running = {
      id: 'abcd1234',
      sessionId: 'abcd1234-s',
      cwd: '/wt',
      kind: 'background',
      pid: 1,
    };
    const listingFromBefore = held();
    responses = [{ ...listing([running]), hold: listingFromBefore.hold }];
    const stale = supervisorService.refresh('timer');
    responses.push({ stdout: '' }, listing([{ ...running, pid: undefined, state: 'stopped' }]));
    await supervisorService.stop(job('abcd1234'));
    listingFromBefore.release();
    await stale;
    expect(readingsOf('t1')).not.toContain('idle');
    await vi.waitFor(() => expect(readingsOf('t1')).toEqual(['stopped']));
  });
});

describe("a session start's signal", () => {
  it('reaches every CLI call a start makes', async () => {
    const start = new AbortController();
    const { signal } = start;
    const row = { id: 'abcd1234', sessionId: 'abcd1234-s', cwd: '/wt', kind: 'background', pid: 1 };
    responses = [{ stdout: 'backgrounded · abcd1234 · t\n' }, listing([row])];
    await supervisorService.dispatch(
      { home: DEFAULT_HOME, cwd: '/wt', name: 't', env: {} },
      { signal },
    );
    await supervisorService.find(job('abcd1234'), { signal });
    await supervisorService.respawn(job('abcd1234'), { signal });
    await supervisorService.stop(job('abcd1234'), { signal });
    await supervisorService.remove(job('abcd1234'), { signal });
    const signalled = calls.filter((c) => c.opts.signal === signal).map((c) => c.args[0]);
    // The background refreshes the verbs fire are no start's: they take none.
    expect(signalled).toEqual(['--bg', 'agents', 'respawn', 'stop', 'rm']);
    // The dispatch's session-id lookup runs under its own budget and the start's signal.
    const lookup = calls[1]!.opts.signal as AbortSignal;
    expect(calls[1]!.args).toContain('--cwd');
    expect(lookup.aborted).toBe(false);
    start.abort();
    expect(lookup.aborted).toBe(true);
  });

  it('an aborted dispatch is no drift', async () => {
    const abort = new AbortController();
    abort.abort();
    drift.reportFindings.mockClear();
    responses = [{ error: Object.assign(new Error('aborted'), { name: 'AbortError' }) }];
    await expect(
      supervisorService.dispatch(
        { home: DEFAULT_HOME, cwd: '/wt', name: 't', env: {} },
        { signal: abort.signal },
      ),
    ).rejects.toThrow('aborted');
    expect(drift.reportFindings.mock.calls.filter(([source]) => source === 'dispatch')).toEqual([]);
  });

  it('an aborted listing is no drift', async () => {
    const abort = new AbortController();
    abort.abort();
    drift.reportFindings.mockClear();
    responses = [{ error: Object.assign(new Error('aborted'), { name: 'AbortError' }) }];
    await expect(
      supervisorService.find(job('abcd1234'), { signal: abort.signal }),
    ).rejects.toThrow();
    expect(drift.reportFindings).not.toHaveBeenCalled();
  });
});

describe("a dispatch's session-id lookup", () => {
  it('gives up within its own budget and keeps the job', async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<void>(() => {});
      responses = [{ stdout: 'backgrounded · abcd1234 · t\n' }, { ...listing([]), hold: never }];
      const settled = vi.fn();
      void supervisorService
        .dispatch({ home: DEFAULT_HOME, cwd: '/wt', name: 't', env: {} })
        .then(settled);
      await vi.advanceTimersByTimeAsync(RESOLVE_SESSION_BUDGET_MS);
      expect(settled).toHaveBeenCalledWith({ jobId: 'abcd1234', sessionId: null });
    } finally {
      vi.useRealTimers();
    }
  });
});
