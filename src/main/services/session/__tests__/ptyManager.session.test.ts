import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Task } from '@shared/types';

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
    find: vi.fn(
      async (_jobId: string): Promise<unknown> => ({ cwd: '/wt/t1', sessionId: 's1', pid: 7 }),
    ),
    dispatch: vi.fn(async (_opts: Record<string, unknown>) => ({
      jobId: 'job-new',
      sessionId: 'sess-new',
    })),
    stop: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  };
});
vi.mock('../SupervisorService', () => ({
  DISPATCH_TIMEOUT_MS: 60_000,
  DispatchError: sup.DispatchError,
  supervisorService: sup,
}));

const tasks = new Map<string, Task>();
/** Tasks whose rows were marked stopped (markTaskSessionStopped). */
const stoppedRows = vi.hoisted(() => [] as string[]);
const sessions: Array<[string, unknown]> = [];
vi.mock('@main/db/DatabaseService', () => ({
  DatabaseService: {
    getProjects: () => [],
    getTask: (id: string) => tasks.get(id),
    setTaskSession: (id: string, s: Partial<Task>) => {
      sessions.push([id, s]);
      Object.assign(tasks.get(id) ?? {}, s);
    },
    markTaskSessionStopped: (id: string) => stoppedRows.push(id),
    isTaskShelved: (t: Task) => Boolean(t.archivedAt),
    getTasksWithSessions: () => [],
    sharesTranscriptDir: () => folder.shared,
  },
}));
/** Whether another task works in t1's folder. */
const folder = vi.hoisted(() => ({ shared: false }));
vi.mock('@main/services/claude/hookSettings', () => ({
  writeHookSettings: () => ({ ok: true }),
  setCommitAttributionValue: () => {},
}));
vi.mock('../taskSettings', () => ({
  writeTaskSettings: (id: string) => `/u/task-settings/${id}.json`,
}));
/** Where the mocked registry says a session's transcript is; a missing file by default. */
const transcript = vi.hoisted(() => ({ path: '/nonexistent/transcript.jsonl' }));
vi.mock('@main/services/claude/claudeSessionRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@main/services/claude')>()),
  sessionTranscriptPath: () => transcript.path,
}));
const latestSession = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
  findLatestSessionId: () => latestSession.value,
  requireSupportedClaude: async () => {},
}));
const defaultEffort = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@main/services/claude/claudeEnv', () => ({
  buildClaudeEnv: () => ({ DASH_TEST: '1' }),
  buildSessionEnv: () => ({}),
  getDefaultEffort: () => defaultEffort.value,
  setClaudeEnvVars: () => {},
  setSyncShellEnv: () => {},
  setDefaultEffort: () => {},
}));

type FakeProc = {
  write: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  onData(cb: (d: string) => void): { dispose(): void };
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): { dispose(): void };
  emit(data: string): void;
  exit(): void;
};

function fakeProc(): FakeProc {
  const data = new Set<(d: string) => void>();
  const exits = new Set<(e: { exitCode: number; signal?: number }) => void>();
  const proc: FakeProc = {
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
    exit: () => [...exits].forEach((cb) => cb({ exitCode: 0, signal: 1 })),
  };
  return proc;
}

const spawned: unknown[] = [];
const ptySpawn = vi.fn();

import {
  startDirectPty,
  startSessionAttach,
  sendRemoteControl,
  stopTaskSession,
  removeTaskSession,
  startTaskSession,
  restartTaskSession,
  restartAndStartTaskSession,
  hasPty,
  killPty,
  releasePageClients,
  outlivesPage,
  __testReset,
  __setPtyModuleForTest,
  setSessionAccess,
} from '../ptyManager';
import { activityMonitor } from '../ActivityMonitor';
import { isHookTarget } from '../hookTarget';

__setPtyModuleForTest({ spawn: ptySpawn });
setSessionAccess({ sessionAccess: () => null });

function procs(): FakeProc[] {
  return spawned as FakeProc[];
}

beforeEach(() => {
  vi.useFakeTimers();
  __testReset();
  activityMonitor.unregister('t1');
  tasks.clear();
  sessions.length = 0;
  for (const fn of [sup.find, sup.dispatch, sup.stop, sup.remove]) fn.mockClear();
  stoppedRows.length = 0;
  spawned.length = 0;
  ptySpawn.mockReset();
  ptySpawn.mockImplementation(() => {
    const p = fakeProc();
    spawned.push(p);
    return p;
  });
  tasks.set('t1', {
    id: 't1',
    name: 'T1',
    path: '/wt/t1',
    permissionMode: 'default',
    model: 'default',
    previousPath: null,
    jobId: 'job-1',
    sessionId: 's1',
  } as Task);
});

afterEach(() => {
  __testReset();
  vi.useRealTimers();
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Hold the next dispatch until the test resolves it with a job id. */
function holdDispatch() {
  const d = deferred<{ jobId: string; sessionId: string }>();
  sup.dispatch.mockImplementationOnce(() => d.promise);
  return (jobId: string) => d.resolve({ jobId, sessionId: `sess-${jobId}` });
}

/** Let the awaited session lookup and spawn run. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function fakeOwner() {
  return { send: vi.fn(), isDestroyed: () => false };
}

describe('sendRemoteControl', () => {
  it('types /rc and submits it 100 ms later', async () => {
    await startDirectPty({ id: 't1', cols: 80, rows: 24 });
    const pane = procs()[0]!;
    sendRemoteControl('t1');
    expect(pane.write.mock.calls).toEqual([['/rc']]);
    await vi.advanceTimersByTimeAsync(100);
    expect(pane.write.mock.calls).toEqual([['/rc'], ['\r']]);
  });
});

describe('stopping or restarting the session under an open pane', () => {
  const exitSends = (owner: ReturnType<typeof fakeOwner>) =>
    owner.send.mock.calls.filter(([channel]) => channel === 'pty:exit:t1');

  it('restartTaskSession tells the pane its attach client is gone', async () => {
    const owner = fakeOwner();
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await restartTaskSession('t1');
    expect(exitSends(owner)).toHaveLength(1);
    expect(sup.stop).toHaveBeenCalledWith('job-1');
    expect(hasPty('t1')).toBe(false);
  });

  it('stopTaskSession (archive, sleep) shows the pane Detached, not re-attaching', async () => {
    const owner = fakeOwner();
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await stopTaskSession('t1', 'manual');
    expect(exitSends(owner)).toEqual([['pty:exit:t1', { exitCode: 0 }]]);
  });

  it('the pane restart path (restartTaskSession) sends a plain exit', async () => {
    const owner = fakeOwner();
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await restartTaskSession('t1');
    expect(exitSends(owner)).toEqual([['pty:exit:t1', { exitCode: 0 }]]);
  });

  it('restartAndStartTaskSession (API restart) re-dispatches and tells the pane to re-attach', async () => {
    const owner = fakeOwner();
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    let stopped!: () => void;
    sup.stop.mockImplementationOnce(() => new Promise<void>((r) => (stopped = r)));
    const restarted = restartAndStartTaskSession('t1');
    await flush();
    expect(exitSends(owner)).toEqual([['pty:exit:t1', { exitCode: 0, reattach: true }]]);
    // The pane answers the exit at once; its start waits for the restart's.
    const reattach = startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await flush();
    expect(ptySpawn).toHaveBeenCalledTimes(1);
    stopped();
    expect(await restarted).toEqual({ jobId: 'job-new' });
    await reattach;
    expect(sup.stop).toHaveBeenCalledWith('job-1');
    expect(sup.dispatch).toHaveBeenCalledTimes(1);
    expect(ptySpawn.mock.calls.at(-1)![1]).toEqual(['attach', 'job-new']);
  });

  it('starts fresh after a restart with no transcript, never another conversation in the folder', async () => {
    latestSession.value = 'someone-elses';
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    // s1 never took a turn: no transcript under the test's paths.
    await restartAndStartTaskSession('t1');
    expect(sup.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeSessionId: null }),
    );
    latestSession.value = null;
  });

  it("resumes the folder's newest conversation for a task with none recorded, unless the folder is shared", async () => {
    latestSession.value = 'newest-in-folder';
    Object.assign(tasks.get('t1')!, { jobId: null, sessionId: null });
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    expect(sup.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeSessionId: 'newest-in-folder' }),
    );
    __testReset();
    folder.shared = true;
    Object.assign(tasks.get('t1')!, { jobId: null, sessionId: null });
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    expect(sup.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeSessionId: null }),
    );
    folder.shared = false;
    latestSession.value = null;
  });

  it('resumes a session with a transcript, and starts fresh with the prompt when asked', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-restart-'));
    transcript.path = path.join(dir, 's1.jsonl');
    fs.writeFileSync(transcript.path, '{}\n');
    try {
      await restartAndStartTaskSession('t1');
      expect(sup.dispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({ resumeSessionId: 's1', prompt: undefined }),
      );
      tasks.get('t1')!.sessionId = 's1';
      await restartAndStartTaskSession('t1', { fresh: true, prompt: 'Resume: read your state.' });
      expect(sup.dispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({ resumeSessionId: null, prompt: 'Resume: read your state.' }),
      );
    } finally {
      transcript.path = '/nonexistent/transcript.jsonl';
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a fresh restart of a task with no job yet never resumes', async () => {
    latestSession.value = 'someone-elses';
    tasks.get('t1')!.jobId = null;
    await restartAndStartTaskSession('t1', { fresh: true });
    expect(sup.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeSessionId: null }),
    );
    latestSession.value = null;
  });

  it('a pane re-attaching over its own client gets no exit', async () => {
    const owner = fakeOwner();
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    expect(exitSends(owner)).toHaveLength(0);
  });
});

describe('a session lifecycle op during a session start', () => {
  beforeEach(() => {
    // A first open: no job yet, so the start dispatches.
    Object.assign(tasks.get('t1')!, { jobId: null });
  });

  it('a kill during the session start spawns no client', async () => {
    const dispatched = holdDispatch();
    const start = startDirectPty({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    await flush();
    killPty('t1');
    dispatched('job-a');
    await refused;
    expect(ptySpawn).not.toHaveBeenCalled();
    expect(hasPty('t1')).toBe(false);
  });

  it('delete during a start stops and removes the job it dispatched', async () => {
    const dispatched = holdDispatch();
    const start = startTaskSession('t1');
    await flush();
    const removed = removeTaskSession('t1');
    dispatched('job-a');
    await Promise.all([start, removed]);
    expect(sup.stop).toHaveBeenCalledWith('job-a');
    expect(sup.remove).toHaveBeenCalledWith('job-a');
  });

  it('archive during a start leaves no running job', async () => {
    const dispatched = holdDispatch();
    const start = startTaskSession('t1');
    await flush();
    const stopped = stopTaskSession('t1', 'task_archived');
    dispatched('job-a');
    await Promise.all([start, stopped]);
    expect(sup.stop).toHaveBeenCalledWith('job-a');
    expect(stoppedRows).toEqual(['t1']);
  });

  it('delete while the pane attaches leaves no attach client', async () => {
    const dispatched = holdDispatch();
    const start = startDirectPty({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    await flush();
    const removed = removeTaskSession('t1');
    dispatched('job-a');
    await Promise.allSettled([start, removed]);
    expect(sup.remove).toHaveBeenCalledWith('job-a');
    expect(hasPty('t1')).toBe(false);
  });

  it('a delete that stopped waiting reaps the job once the dispatch lands', async () => {
    const dispatched = holdDispatch();
    const start = startTaskSession('t1');
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    await flush();
    const removed = removeTaskSession('t1');
    await vi.advanceTimersByTimeAsync(60_000);
    await removed;
    expect(sup.stop).not.toHaveBeenCalled();
    tasks.delete('t1');
    dispatched('job-a');
    await refused;
    expect(sup.stop).toHaveBeenCalledWith('job-a');
    expect(sup.remove).toHaveBeenCalledWith('job-a');
  });

  it('a restart during a start re-dispatches', async () => {
    const owner = fakeOwner();
    const dispatched = holdDispatch();
    const attach = startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    await flush();
    const restarted = restartTaskSession('t1');
    dispatched('job-a');
    await Promise.allSettled([attach, restarted]);
    expect(sup.stop).toHaveBeenCalledWith('job-a');
    expect(sup.remove).toHaveBeenCalledWith('job-a');
    // The pane's restart path re-attaches once the restart resolves.
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: owner as never });
    expect(sup.dispatch).toHaveBeenCalledTimes(2);
    expect(ptySpawn.mock.calls.at(-1)![1]).toEqual(['attach', 'job-new']);
  });

  it("a kill while a foreign session's attach starts spawns no client", async () => {
    const start = startSessionAttach({ jobId: 'j9', cwd: '/x', cols: 80, rows: 24 });
    const refused = expect(start).rejects.toMatchObject({ code: 'CANCELLED' });
    killPty('session:j9');
    await refused;
    expect(ptySpawn).not.toHaveBeenCalled();
  });
});

describe('a task session being removed', () => {
  it('a hook or a listing during removal does not bring the activity entry back', async () => {
    activityMonitor.ensure('t1');
    const stop = deferred();
    sup.stop.mockImplementationOnce(() => stop.promise);
    const removed = removeTaskSession('t1');
    await flush();
    // The dying session's SessionEnd hook, and the listing the stop triggers.
    expect(isHookTarget('t1')).toBe(false);
    activityMonitor.applySupervisor('t1', { state: 'stopped' }, 15_000);
    stop.resolve();
    await removed;
    expect(activityMonitor.has('t1')).toBe(false);
  });

  it("a removal that fails still drops the task's activity entry", async () => {
    activityMonitor.ensure('t1');
    sup.remove.mockRejectedValueOnce(new Error('rm failed'));
    await expect(removeTaskSession('t1')).rejects.toThrow('rm failed');
    expect(activityMonitor.has('t1')).toBe(false);
  });

  it('hooks are accepted again once the removal is done', async () => {
    await removeTaskSession('t1');
    tasks.get('t1')!.jobId = 'job-2';
    expect(isHookTarget('t1')).toBe(true);
  });
});

describe("the old session's last hook during a restart (M5, not reproduced)", () => {
  // Pinned, not fixed: the old session's SessionEnd fires as `claude stop`
  // ends it, so it lands before the new job's dispatch returns, and that
  // dispatch's busy (a first prompt) comes after it. Only a hook that outlived
  // stop, rm and a whole dispatch could leave the new session idle.
  it("a SessionEnd while the old job stops leaves the new session's turn busy", async () => {
    activityMonitor.ensure('t1');
    const stop = deferred();
    sup.stop.mockImplementationOnce(() => stop.promise);
    const restarted = restartAndStartTaskSession('t1', { prompt: 'Go on.' });
    await flush();
    activityMonitor.setIdle('t1');
    stop.resolve();
    await restarted;
    expect(activityMonitor.getAll().t1?.state).toBe('busy');
  });
});

describe('a page reload or crash', () => {
  it('kills the attach clients the page started, quietly, and leaves the session running', async () => {
    const page = fakeOwner();
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: page as never });
    releasePageClients(page as never);
    expect(procs()[0]!.kill).toHaveBeenCalledWith('SIGTERM');
    expect(hasPty('t1')).toBe(false);
    expect(page.send).not.toHaveBeenCalled();
    expect(sup.stop).not.toHaveBeenCalled();
  });

  it("leaves another page's attach clients alone", async () => {
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: fakeOwner() as never });
    releasePageClients(fakeOwner() as never);
    expect(hasPty('t1')).toBe(true);
  });

  it('refuses a start that awaited the session across the reload', async () => {
    const page = fakeOwner();
    let found!: () => void;
    sup.find.mockImplementationOnce(
      () => new Promise((r) => (found = () => r({ cwd: '/wt/t1', sessionId: 's1', pid: 7 }))),
    );
    const start = startDirectPty({ id: 't1', cols: 80, rows: 24, sender: page as never });
    const refused = expect(start).rejects.toThrow(/reloaded/);
    await flush();
    releasePageClients(page as never);
    found();
    await refused;
    expect(ptySpawn).not.toHaveBeenCalled();
    // The next page starts as usual.
    await startDirectPty({ id: 't1', cols: 80, rows: 24, sender: page as never });
    expect(hasPty('t1')).toBe(true);
  });

  it('keeps what the next page re-adopts: shells and services, not attach clients', () => {
    expect(outlivesPage('agent')).toBe(false);
    expect(outlivesPage('shell')).toBe(true);
    expect(outlivesPage('service')).toBe(true);
  });
});
