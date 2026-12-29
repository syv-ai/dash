import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ list: vi.fn(), windowsOf: vi.fn() }));
vi.mock('../host', async () => ({
  ...(await vi.importActual<object>('../host/types')),
  processHost: () => host,
}));
vi.mock('electron', () => ({ app: { getPath: () => '/data/Dash' } }));
vi.mock('@main/utils/appWindow', () => ({}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/utils/devMemoryLog', () => ({ devMemoryLog: {} }));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: vi.fn() } }));
vi.mock('@main/db', () => ({
  databaseService: { getTask: () => ({ id: 't1', jobId: 'job1' }), getProject: () => undefined },
}));
const session = { home: 'default', id: 'job1', kind: 'background', pid: 200 };
vi.mock('@main/services/session', () => ({
  isJobRunning: () => true,
  supervisorService: { listAll: async () => [session], mayRun: () => true },
}));

import type { ProcRow } from '../host';
import { systemHealthService } from '../SystemHealthService';

const row = (pid: number, ppid: number, command: string): ProcRow => ({
  pid,
  ppid,
  rssKb: 0,
  startedAt: pid,
  isStartExact: true,
  leadsSession: false,
  command,
});
const EDGE = '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"';
/** 200 session ── 210 bash ── 211 jupyter ─┬─ 212 the browser it opened ── 213 a renderer
 *                                          └─ 214 a kernel */
const TREE = [
  row(process.pid, 0, 'Dash.exe'),
  row(200, 0, 'claude.exe --session-id a'),
  row(210, 200, 'bash.exe -c jupyter'),
  row(211, 210, 'python.exe jupyter'),
  row(212, 211, `${EDGE} --single-argument http://localhost:8888`),
  row(213, 212, `${EDGE} --type=renderer`),
  row(214, 211, 'python.exe kernel'),
];

describe('what has a window of its own, on Windows', () => {
  let running: ProcRow[];
  let killed: number[];
  const stop = (pid: number) =>
    systemHealthService.stopProcess({ taskId: 't1', pid, startedAt: pid, detached: false });

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    running = TREE;
    killed = [];
    // A child of one that has ended has no parent there.
    host.list
      .mockReset()
      .mockImplementation(async () =>
        running.map((r) =>
          running.some((p) => p.pid === r.ppid) ? r : { ...r, ppid: 0, orphanOf: r.ppid },
        ),
      );
    host.windowsOf.mockReset().mockImplementation(async (_: unknown, pids: ReadonlySet<number>) => {
      return new Set([212].filter((pid) => pids.has(pid)));
    });
    vi.spyOn(process, 'kill').mockImplementation((pid) => {
      killed.push(pid);
      running = running.filter((r) => r.pid !== pid);
      return true;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('goes on with what is under it, and is named, when what started it is stopped', async () => {
    await expect(stop(210)).resolves.toEqual({
      kind: 'window-open',
      left: {
        processes: [{ pid: 212, command: expect.stringContaining('msedge.exe') }],
        reason: 'It has a window open, which only you can close.',
      },
    });
    expect(killed.sort()).toEqual([210, 211, 214]);
  });

  it('goes on, and is named, when the task is archived', async () => {
    const started = (await systemHealthService.sessionProcesses('t1'))!;
    running = running.filter((r) => r.pid !== 200);
    await expect(systemHealthService.endSurvivors(started)).resolves.toMatchObject({
      processes: [{ pid: 212 }],
      reason: 'It has a window open, which only you can close.',
    });
    expect(killed.sort()).toEqual([210, 211, 214]);
  });

  it('keeps everything running where Windows does not say what has one', async () => {
    host.windowsOf.mockRejectedValue(new Error('PowerShell ended'));
    await expect(stop(210)).rejects.toThrow('could not tell whether it has a window open');
    expect(killed).toEqual([]);
  });

  /** Windows answers for what runs still, once `meanwhile` has happened. */
  const whileAsked = (meanwhile: () => void) =>
    host.windowsOf.mockImplementationOnce(async (_: unknown, pids: ReadonlySet<number>) => {
      meanwhile();
      const gone = (pid: number) => !running.some((r) => r.pid === pid);
      return new Set([...pids].filter((pid) => pid === 212 || gone(pid)));
    });

  it('is asked before the listing that says what is ended: a pid given again meanwhile is neither ended nor named', async () => {
    whileAsked(() => {
      running = running.map((r) =>
        r.pid === 213 || r.pid === 214 ? { ...row(r.pid, 0, 'person.exe'), startedAt: 215 } : r,
      );
    });
    await expect(stop(210)).resolves.toMatchObject({
      kind: 'window-open',
      left: { processes: [{ pid: 212 }] },
    });
    expect(killed.sort()).toEqual([210, 211]);
  });

  it('is nothing that ended meanwhile, nor what is under that', async () => {
    whileAsked(() => {
      running = running.filter((r) => ![210, 212, 213].includes(r.pid));
    });
    await expect(stop(210)).resolves.toEqual({ kind: 'stopped', apart: [] });
    expect(killed.sort()).toEqual([211, 214]);
  });

  it('is asked again of what comes to be ended later', async () => {
    // It starts the browser as it is ended, and won't go at once.
    const [browser] = TREE.filter((r) => r.pid === 212);
    running = TREE.filter((r) => r.pid !== 212 && r.pid !== 213);
    let refusals = 1;
    vi.mocked(process.kill).mockImplementation((pid) => {
      killed.push(pid);
      if (pid === 211 && refusals-- > 0) {
        running = [...running, browser!];
        return true;
      }
      running = running.filter((r) => r.pid !== pid);
      return true;
    });
    await expect(stop(210)).resolves.toMatchObject({
      kind: 'window-open',
      left: { processes: [{ pid: 212 }] },
    });
    expect(killed).not.toContain(212);
    expect(killed.filter((pid) => pid === 211)).toHaveLength(2);
  });
});
