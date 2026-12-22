import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemReport } from '@shared/systemHealth';
import { installDriftReporter } from '@main/claudeContract/driftReporter';
import type { DriftReport } from '@main/claudeContract/types';
import { renamed, restartTree } from './helpers/restartTree';

const window = vi.hoisted(() => ({ onScreen: true }));
const broadcast = vi.hoisted(() => vi.fn());
/** Answers `ps`, once `hold` settles when there is one; null fails it. */
const listing = vi.hoisted(() => ({
  ps: null as string | null,
  reads: [] as string[],
  hold: null as Promise<void> | null,
  /** How many of the next listings with start times fail. */
  failStarts: 0,
  footprints: '',
  /** When the ages in `ps` were read. */
  at: 0,
}));
const supervisor = vi.hoisted(() => ({
  listed: true,
  /** The rows Dash last read, and what Claude Code answers now; null fails it. */
  last: [] as object[],
  now: [] as object[] | null,
}));
/** `listing.ps` with each age as a start time, and this process in it. */
const withStarts = (ps: string) => {
  const lines = ps.split('\n').map((line) => {
    const [, pid, ppid, minutes, seconds, command] = /^(\d+) (\d+) \d+ (\d+):(\d+) (.*)$/.exec(
      line,
    )!;
    const at = new Date(listing.at - (Number(minutes) * 60 + Number(seconds)) * 1000);
    const [day, date, month, year, time] = at.toUTCString().replace(',', '').split(' ');
    return `${pid} ${ppid} ${day} ${month} ${date} ${time} ${year} ${command}`;
  });
  const self = `${process.pid} 1 Tue Dec  1 03:28:25 2026 Dash`;
  return (ps.includes(' Dash') ? lines : [...lines, self]).join('\n');
};

const appEvents = vi.hoisted(() => new Map<string, () => void>());
vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: () => void) => void appEvents.set(event, listener),
    getAppMetrics: () => [],
  },
}));
// Linux's `/proc/meminfo`: fake timers don't wait for a real read.
vi.mock('fs/promises', () => ({
  readFile: async () => 'MemTotal: 16000000 kB\nMemAvailable: 8000000 kB\n',
}));
vi.mock('@main/utils/appWindow', () => ({
  isAppOnScreen: () => window.onScreen,
  isAppFocused: () => window.onScreen,
  mainWindow: () => null,
  notifyDesktop: vi.fn(),
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast }));
vi.mock('@main/utils/devMemoryLog', () => ({ devMemoryLog: {} }));
vi.mock('@main/services/telemetry', () => ({ telemetryService: {} }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTasksWithSessions: () => [{ id: 't1', name: 'One', jobId: 'job1' }],
    // `shelved` is archived with a session that still runs.
    getTask: (id: string) => (id === 't1' || id === 'shelved' ? { id, jobId: 'job1' } : undefined),
  },
}));
vi.mock('@main/services/session', () => ({
  isJobRunning: (row: { pid?: number; state?: string }) =>
    row.pid !== undefined && row.state !== 'stopped',
  supervisorService: {
    getSessions: () => (supervisor.listed ? supervisor.last : []),
    hasListed: () => supervisor.listed,
    list: async () => {
      if (!supervisor.now) throw new Error('claude timed out');
      return supervisor.now;
    },
  },
}));
vi.mock('child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    _opts: unknown,
    done: (err: Error | null, out?: { stdout: string }) => void,
  ) => {
    if (file !== 'ps') return done(null, { stdout: listing.footprints });
    listing.reads.push(args[2]!);
    if (args[2]!.includes('lstart=')) {
      if (listing.failStarts > 0) {
        listing.failStarts -= 1;
        return done(new Error('ps timed out'));
      }
      return done(null, { stdout: listing.ps === null ? '' : withStarts(listing.ps) });
    }
    const answer = () =>
      listing.ps === null ? done(new Error('ps timed out')) : done(null, { stdout: listing.ps });
    if (listing.hold) void listing.hold.then(answer);
    else answer();
  },
}));

import { HIDDEN_SAMPLE_MS, SAMPLE_MS, systemHealthService } from '../SystemHealthService';

/** Turning the icon on sends the last sample again at once; `snapshots` counts from after it. */
const settings = (on: boolean) => {
  systemHealthService.configure({ alerts: false, indicator: on, thresholdGb: 6 });
  broadcast.mockClear();
};
const snapshots = () =>
  broadcast.mock.calls.filter(([channel]) => channel === 'systemHealth:snapshot').length;

let release: Array<() => void>;
let failures: unknown[];
const watch = () => {
  const reports: SystemReport[] = [];
  failures = [];
  release.push(
    systemHealthService.watch({
      onReport: (r) => void reports.push(r),
      onFailure: (err) => void failures.push(err),
    }),
  );
  return reports;
};
/** Holds every `ps` from now on; the returned function lets them answer. */
const holdPs = () => {
  let letGo = () => {};
  listing.hold = new Promise((resolve) => (letGo = resolve));
  return async () => {
    listing.hold = null;
    letGo();
    await vi.advanceTimersByTimeAsync(0);
  };
};

let startsAt = Date.now();

const { platform } = process;
const setPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value });

// Each reads the machine its own way. Windows has no process table (and no control API to read it).
describe.each(['darwin', 'linux'] as const)('SystemHealthService on %s', (os) => {
  afterAll(() => setPlatform(platform));
  beforeEach(() => {
    setPlatform(os);
    // Past the time a report is reused, so no test reads another's.
    vi.useFakeTimers({ now: (startsAt += 3 * 60 * 60_000) });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.onScreen = true;
    listing.ps = '200 1 1024 10:00 claude\n201 200 2048 05:00 node app.js';
    listing.reads = [];
    listing.hold = null;
    listing.failStarts = 0;
    listing.footprints = '';
    listing.at = Date.now();
    supervisor.listed = true;
    supervisor.last = [{ id: 'job1', pid: 200, startedAt: 0 }];
    supervisor.now = supervisor.last;
    release = [];
    broadcast.mockClear();
  });
  afterEach(async () => {
    for (const off of release) off();
    settings(false);
    systemHealthService.setLive(false);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('samples for a watch with no window on screen, and keeps the renderer to its own cadence', async () => {
    window.onScreen = false;
    settings(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(snapshots()).toBe(1);
    const points = systemHealthService.historyPoints().length;

    const reports = watch();
    await vi.advanceTimersByTimeAsync(HIDDEN_SAMPLE_MS - 10_000);
    expect(reports.length).toBeGreaterThanOrEqual(Math.floor(HIDDEN_SAMPLE_MS / SAMPLE_MS));
    expect(snapshots()).toBe(1);
    expect(systemHealthService.historyPoints()).toHaveLength(points);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(snapshots()).toBe(2);
  });

  it('serves the renderer and every watch from one ps', async () => {
    settings(true);
    const [a, b] = [watch(), watch()];
    await vi.advanceTimersByTimeAsync(10_000);
    const before = { reads: listing.reads.length, a: a.length, b: b.length, sent: snapshots() };
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);
    expect(listing.reads.length - before.reads).toBe(1);
    expect([a.length - before.a, b.length - before.b, snapshots() - before.sent]).toEqual([
      1, 1, 1,
    ]);
  });

  it('samples for a watch with both settings off, and stops with the last one', async () => {
    const reports = watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.tasks[0]).toMatchObject({
      taskId: 't1',
      processes: [{ pid: 201, command: 'node app.js', ageSec: 300 }],
    });
    expect(snapshots()).toBe(0);

    release.pop()!();
    listing.reads = [];
    await vi.advanceTimersByTimeAsync(HIDDEN_SAMPLE_MS);
    expect(listing.reads).toEqual([]);
  });

  describe("after Claude Code's supervisor came to hang under a task", () => {
    /** The tree as `ps` prints it, 1 MB a process. */
    const psOf = (tree: typeof restartTree) =>
      tree.map((r) => `${r.pid} ${r.ppid} 1024 10:00 ${r.command}`).join('\n');
    const drift = () => {
      const sent: DriftReport[] = [];
      installDriftReporter({ dir: null, send: (report) => sent.push(report) > 0 });
      return sent;
    };
    beforeEach(() => {
      listing.ps = psOf(restartTree);
      // The listing names other tasks' sessions, and nobody's, beside t1's.
      supervisor.last.push({ id: 'b', pid: 232 }, { pid: 242, kind: 'interactive' });
    });

    it("reads the task's own memory and processes, and reports no drift", async () => {
      const sent = drift();
      const [task] = (await systemHealthService.read()).tasks;
      expect(task!.memoryBytes).toBe(7 * 1024 ** 2);
      expect(task!.processes.map((p) => [p.pid, p.processCount])).toEqual([
        [210, 5],
        [260, 1],
      ]);
      expect(sent).toEqual([]);
    });

    it('reports once that Claude Code names a process otherwise, and still answers', async () => {
      const sent = drift();
      listing.ps = psOf(renamed(restartTree, 'bg-pty-host', 'bg-relay'));
      const reports = watch();
      await vi.advanceTimersByTimeAsync(2 * SAMPLE_MS);
      expect(reports).toHaveLength(3);
      expect(reports[0]!.tasks[0]!.processes.map((p) => p.pid)).toContain(210);
      expect(sent).toMatchObject([
        {
          source: 'process-tree',
          kind: 'unknown-enum-value',
          path: 'session-parent',
          value: 'bg-relay',
        },
      ]);
    });

    it("reports a session's pid that is not Claude Code's", async () => {
      const sent = drift();
      listing.ps = '200 1 1024 10:00 vim x\n201 200 1024 10:00 sh';
      expect((await systemHealthService.read()).tasks[0]!.processes).toEqual([]);
      expect(sent).toMatchObject([{ kind: 'unparseable-output', path: 'session' }]);
    });
  });

  it("names a process left running in the icon's snapshot, with no watch", async () => {
    listing.ps = '200 1 1024 03:00:00 claude\n201 200 2097152 02:00:00 electron .';
    if (os === 'darwin') listing.footprints = `201 ${2 * 1024 ** 3}`;
    settings(true);
    await vi.advanceTimersByTimeAsync(10_000);
    const [, snapshot] = broadcast.mock.calls.find(([c]) => c === 'systemHealth:snapshot')!;
    expect(snapshot.tasks).toMatchObject([
      { taskId: 't1', leftRunning: [{ pid: 201, command: 'electron .', ageSec: 7_200 }] },
    ]);
  });

  it.runIf(os === 'darwin')(
    'calls nothing left running by RSS until three samples in a row had no footprint',
    async () => {
      listing.ps = '200 1 1024 03:00:00 claude\n201 200 2097152 02:00:00 electron .';
      // The count runs on over readings: one with footprints starts it again.
      listing.footprints = '201 1';
      await systemHealthService.read();
      listing.footprints = '';
      const reports = watch();
      await vi.advanceTimersByTimeAsync(2 * SAMPLE_MS);
      const flags = reports.map((r) => [r.metric, r.tasks[0]!.processes[0]!.leftRunning]);
      expect(flags).toEqual([
        ['rss', false],
        ['rss', false],
        ['rss', true],
      ]);
    },
  );

  it('leaves out a session Claude Code lists as stopped, whatever pid it still has', async () => {
    supervisor.last = [{ id: 'job1', pid: 200, startedAt: 0, state: 'stopped' }];
    const reports = watch();
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);
    expect(reports.map((r) => r.tasks)).toEqual([[], []]);
  });

  describe('ending processes', () => {
    /** Pids that run, and those of them that ignore SIGTERM. */
    let running: Set<number>;
    let stubborn: Set<number>;
    /** Pids of another user's, which Dash may not signal. */
    let foreign: Set<number>;
    let sent: Array<[number, string]>;
    beforeEach(() => {
      listing.ps = [
        '200 1 1024 10:00 claude',
        '201 200 2048 05:00 zsh -c dev',
        '202 201 2048 05:00 node dev.js',
        '203 200 2048 05:00 node mcp.js',
      ].join('\n');
      running = new Set([200, 201, 202, 203]);
      stubborn = new Set();
      foreign = new Set();
      sent = [];
      vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
        if (!running.has(pid)) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        if (foreign.has(pid)) throw Object.assign(new Error('not yours'), { code: 'EPERM' });
        if (signal === 0) return true;
        sent.push([pid, String(signal)]);
        if (signal === 'SIGKILL' || !stubborn.has(pid)) running.delete(pid);
        return true;
      });
    });

    it('stops a process a task started with what is under it, and samples again', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const before = snapshots();
      await expect(systemHealthService.stopProcess('t1', 201)).resolves.toBe('stopped');
      expect(sent).toEqual([
        [202, 'SIGTERM'],
        [201, 'SIGTERM'],
      ]);
      await vi.advanceTimersByTimeAsync(0);
      expect(snapshots()).toBe(before + 1);
    });

    it.each([
      ['the session', 200],
      ['a process below the direct child', 202],
    ])('refuses %s, and signals nothing', async (_what, pid) => {
      await expect(systemHealthService.stopProcess('t1', pid)).rejects.toThrow(
        'no longer the task',
      );
      expect(sent).toEqual([]);
    });

    it('tells a process that has ended from a session that does not run', async () => {
      await expect(systemHealthService.stopProcess('t1', 999)).resolves.toBe('already-ended');
      await expect(systemHealthService.stopProcess('t2', 201)).resolves.toBe('no-session');
      supervisor.now = [{ id: 'job1', pid: 200, state: 'stopped' }];
      await expect(systemHealthService.stopProcess('t1', 201)).resolves.toBe('no-session');
      supervisor.now = [{ id: 'other', pid: 200 }];
      await expect(systemHealthService.stopProcess('t1', 201)).resolves.toBe('no-session');
      expect(sent).toEqual([]);
    });

    it("goes by the session's pid as Claude Code lists it now", async () => {
      supervisor.now = [{ id: 'job1', pid: 300 }];
      listing.ps += '\n300 1 1024 00:30 claude\n301 300 1024 00:20 node new.js';
      running.add(301);
      await expect(systemHealthService.stopProcess('t1', 201)).rejects.toThrow(
        'no longer the task',
      );
      const started = await systemHealthService.sessionProcesses('t1');
      expect(started.map((p) => p.pid)).toEqual([301]);
      expect(sent).toEqual([]);
    });

    it.each([
      ['Claude Code does not answer', () => void (supervisor.now = null)],
      ['its answer is no listing', () => void (supervisor.now = [])],
      [
        "the session's pid is another program's",
        () => void (listing.ps = '200 1 1 00:03 vim x\n201 200 1 00:02 sh'),
      ],
      ['ps gives nothing', () => void (listing.ps = '200 1 1 00:03 claude Dash')],
      ['ps fails twice', () => void (listing.failStarts = 2)],
    ])('signals nothing and throws when %s', async (_what, given) => {
      given();
      await expect(systemHealthService.stopProcess('t1', 201)).rejects.toMatchObject({
        name: 'IpcError',
      });
      given();
      await expect(systemHealthService.sessionProcesses('t1')).rejects.toThrow('Dash could not');
      expect(sent).toEqual([]);
    });

    it('reads the processes once more when ps fails', async () => {
      listing.failStarts = 1;
      expect(await systemHealthService.sessionProcesses('t1')).toHaveLength(3);
    });

    it('never ends the Dash that runs under a task, nor what that Dash runs on', async () => {
      listing.ps += `\n${process.pid} 202 1024 04:00 Dash\n205 201 1024 04:30 vite`;
      await expect(systemHealthService.stopProcess('t1', 201)).rejects.toThrow('Dash itself runs');
      const started = await systemHealthService.sessionProcesses('t1');
      expect(started.map((p) => p.pid)).toEqual([203]);
      expect(sent).toEqual([]);
    });

    it('reads the processes of an archived task whose session still runs', async () => {
      expect(await systemHealthService.sessionProcesses('shelved')).toHaveLength(3);
    });

    it("says so when one still runs after the grace, as another user's does", async () => {
      foreign.add(202);
      const stopped = systemHealthService.stopProcess('t1', 201);
      const refused = expect(stopped).rejects.toThrow(
        'Still running after Dash tried to end it: pid 202',
      );
      await vi.advanceTimersByTimeAsync(5_000);
      await refused;
      expect(sent).toEqual([[201, 'SIGTERM']]);
    });

    it('says so when it cannot list what is left after the grace', async () => {
      stubborn.add(202);
      const stopped = systemHealthService.stopProcess('t1', 201);
      const refused = expect(stopped).rejects.toThrow('could not list');
      await vi.advanceTimersByTimeAsync(1_000);
      listing.failStarts = 2;
      await vi.advanceTimersByTimeAsync(3_000);
      await refused;
      expect(sent).not.toContainEqual([202, 'SIGKILL']);
    });

    it('samples again when the sample in flight was taken before the stop', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const letGo = holdPs();
      systemHealthService.setLive(true);
      await vi.advanceTimersByTimeAsync(0);
      const before = snapshots();
      await systemHealthService.stopProcess('t1', 201);
      await letGo();
      await vi.advanceTimersByTimeAsync(0);
      expect(snapshots()).toBe(before + 2);
    });

    it('kills one that ignores SIGTERM, though its parent is gone by then', async () => {
      stubborn.add(202);
      const stopped = systemHealthService.stopProcess('t1', 201);
      await vi.advanceTimersByTimeAsync(1_000);
      listing.ps = '200 1 1024 10:00 claude\n202 1 2048 05:00 renamed on SIGTERM';
      expect(sent).not.toContainEqual([202, 'SIGKILL']);
      await vi.advanceTimersByTimeAsync(3_000);
      await stopped;
      expect(sent.at(-1)).toEqual([202, 'SIGKILL']);
    });

    it('kills nothing on a pid another process took during the grace', async () => {
      stubborn.add(202);
      const stopped = systemHealthService.stopProcess('t1', 201);
      await vi.advanceTimersByTimeAsync(1_000);
      listing.ps = '200 1 1024 10:00 claude\n202 1 2048 00:01 node dev.js';
      await vi.advanceTimersByTimeAsync(3_000);
      await stopped;
      expect(sent.map(([, signal]) => signal)).not.toContain('SIGKILL');
    });

    it('ends only what outlived the session', async () => {
      const started = await systemHealthService.sessionProcesses('t1');
      running = new Set([201, 202]);
      listing.ps = '201 1 2048 05:00 zsh -c dev\n202 201 2048 05:00 node dev.js';
      await systemHealthService.endSurvivors(started);
      expect(sent.map(([pid]) => pid)).toEqual([202, 201]);
    });
  });

  it('answers calls that come together, or just after, from one ps', async () => {
    const [a, b] = await Promise.all([systemHealthService.read(), systemHealthService.read()]);
    expect(b).toBe(a);
    expect(await systemHealthService.read()).toBe(a);
    expect(listing.reads).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    await systemHealthService.read();
    expect(listing.reads).toHaveLength(2);
  });

  it('never reports a failed ps as every session having ended', async () => {
    listing.ps = null;
    const reports = watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(reports).toEqual([]);
    expect(failures).toHaveLength(1);
    await expect(systemHealthService.read()).rejects.toThrow('could not list the processes');

    listing.ps = '200 1 1024 10:00 claude';
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);
    expect(reports).toHaveLength(1);
  });

  it("refuses a report until Claude Code has told Dash its sessions, but not the renderer's", async () => {
    supervisor.listed = false;
    settings(true);
    const reports = watch();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reports).toEqual([]);
    expect(failures.length).toBeGreaterThan(0);
    expect(snapshots()).toBe(1);
    await expect(systemHealthService.read()).rejects.toThrow("hasn't read its sessions yet");

    supervisor.listed = true;
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);
    expect(reports[0]!.tasks.map((t) => t.taskId)).toEqual(['t1']);
  });

  describe('with a sample in flight', () => {
    it('serves a popover that opens from that sample, without a second ps', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const sent = snapshots();
      const letGo = holdPs();
      const reports = watch();
      await vi.advanceTimersByTimeAsync(0);
      listing.reads = [];
      systemHealthService.setLive(true);
      await vi.advanceTimersByTimeAsync(100);
      expect(listing.reads).toEqual([]);

      await letGo();
      expect(reports).toHaveLength(1);
      expect(snapshots()).toBe(sent + 1);
    });

    it('serves a window that comes back into focus from that sample', async () => {
      window.onScreen = false;
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000 + SAMPLE_MS);
      expect(snapshots()).toBe(1);
      const letGo = holdPs();
      watch();
      await vi.advanceTimersByTimeAsync(0);
      appEvents.get('browser-window-focus')!();
      await vi.advanceTimersByTimeAsync(0);
      await letGo();
      expect(snapshots()).toBe(2);
    });

    it('takes a setting turned on meanwhile: its first sample still comes', async () => {
      const letGo = holdPs();
      watch();
      await vi.advanceTimersByTimeAsync(0);
      settings(true);
      await letGo();
      expect(snapshots()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(snapshots()).toBe(1);
    });

    it('serves a watch that joins from that sample', async () => {
      const letGo = holdPs();
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const reports = watch();
      await vi.advanceTimersByTimeAsync(100);
      await letGo();
      expect(reports).toHaveLength(1);
      expect(listing.reads).toHaveLength(1);
    });

    it('stops for good when told to, watches and all', async () => {
      const letGo = holdPs();
      settings(true);
      const reports = watch();
      await vi.advanceTimersByTimeAsync(10_000);
      systemHealthService.stop();
      await letGo();
      listing.reads = [];
      await vi.advanceTimersByTimeAsync(HIDDEN_SAMPLE_MS);
      expect(listing.reads).toEqual([]);
      expect(reports).toEqual([]);
    });
  });
});
