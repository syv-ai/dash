import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemReport } from '@shared/systemHealth';

const window = vi.hoisted(() => ({ onScreen: true }));
const broadcast = vi.hoisted(() => vi.fn());
/** Answers `ps`, once `hold` settles when there is one; null fails it. */
const listing = vi.hoisted(() => ({
  ps: null as string | null,
  reads: [] as string[],
  hold: null as Promise<void> | null,
}));
const supervisor = vi.hoisted(() => ({ listed: true }));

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
  databaseService: { getTasksWithSessions: () => [{ id: 't1', name: 'One', jobId: 'job1' }] },
}));
vi.mock('@main/services/session', () => ({
  supervisorService: {
    getSessions: () => (supervisor.listed ? [{ id: 'job1', pid: 200, startedAt: 0 }] : []),
    hasListed: () => supervisor.listed,
  },
}));
vi.mock('child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    _opts: unknown,
    done: (err: Error | null, out?: { stdout: string }) => void,
  ) => {
    if (file !== 'ps') return done(null, { stdout: '' });
    listing.reads.push(args[2]!);
    const answer = () =>
      listing.ps === null ? done(new Error('ps timed out')) : done(null, { stdout: listing.ps });
    if (listing.hold) void listing.hold.then(answer);
    else answer();
  },
}));

import { HIDDEN_SAMPLE_MS, SAMPLE_MS, systemHealthService } from '../SystemHealthService';

/** Turning the icon on sends the last sample again at once; `snapshots` counts from after it. */
const settings = (on: boolean, alerts = false) => {
  systemHealthService.configure({ alerts, indicator: on, thresholdGb: 6 });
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

const { platform } = process;
const setPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value });

// Each reads the machine its own way. Windows has no process table (and no control API to read it).
describe.each(['darwin', 'linux'] as const)('SystemHealthService on %s', (os) => {
  afterAll(() => setPlatform(platform));
  beforeEach(() => {
    setPlatform(os);
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.onScreen = true;
    listing.ps = '200 1 1024 10:00 claude\n201 200 2048 05:00 node app.js';
    listing.reads = [];
    listing.hold = null;
    supervisor.listed = true;
    release = [];
    broadcast.mockClear();
  });
  afterEach(async () => {
    for (const off of release) off();
    settings(false);
    systemHealthService.setLive(false);
    // Past the time a report is reused, so no test reads another's.
    await vi.advanceTimersByTimeAsync(10_000);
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

  it('asks for command lines only while someone reads them', async () => {
    settings(false, true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(listing.reads).toEqual(['pid=,ppid=,rss=']);
    watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(listing.reads.at(-1)).toContain('args=');
  });

  it("names a process left running in the icon's snapshot, with no watch", async () => {
    listing.ps = '200 1 1024 03:00:00 claude\n201 200 2097152 02:00:00 electron .';
    settings(true);
    await vi.advanceTimersByTimeAsync(10_000);
    const [, snapshot] = broadcast.mock.calls.find(([c]) => c === 'systemHealth:snapshot')!;
    expect(snapshot.tasks).toMatchObject([
      { taskId: 't1', leftRunning: [{ pid: 201, command: 'electron .', ageSec: 7_200 }] },
    ]);
  });

  describe('ending processes', () => {
    /** Pids that run, and those of them that ignore SIGTERM. */
    let running: Set<number>;
    let stubborn: Set<number>;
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
      sent = [];
      vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
        if (!running.has(pid)) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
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
      await expect(systemHealthService.stopProcess('t1', 201)).resolves.toBe(true);
      expect(sent).toEqual([
        [202, 'SIGTERM'],
        [201, 'SIGTERM'],
      ]);
      await vi.advanceTimersByTimeAsync(0);
      expect(snapshots()).toBe(before + 1);
    });

    it.each([
      ['the session', 't1', 200],
      ['a process below the direct child', 't1', 202],
      ['a pid that is gone', 't1', 999],
      ['a task with no session', 't2', 201],
    ])('signals nothing for %s', async (_what, taskId, pid) => {
      await expect(systemHealthService.stopProcess(taskId, pid)).resolves.toBe(false);
      expect(sent).toEqual([]);
    });

    it('does not take a failed listing for a process that ended', async () => {
      listing.ps = null;
      await expect(systemHealthService.stopProcess('t1', 201)).rejects.toThrow('could not list');
      expect(sent).toEqual([]);
    });

    it('kills one that ignores SIGTERM, though its parent is gone by then', async () => {
      stubborn.add(202);
      const stopped = systemHealthService.stopProcess('t1', 201);
      await vi.advanceTimersByTimeAsync(1_000);
      listing.ps = '200 1 1024 10:03 claude\n202 1 2048 05:03 node dev.js';
      expect(sent).not.toContainEqual([202, 'SIGKILL']);
      await vi.advanceTimersByTimeAsync(3_000);
      await stopped;
      expect(sent.at(-1)).toEqual([202, 'SIGKILL']);
    });

    it('kills nothing on a pid another process took during the grace', async () => {
      stubborn.add(202);
      const stopped = systemHealthService.stopProcess('t1', 201);
      await vi.advanceTimersByTimeAsync(1_000);
      listing.ps = '200 1 1024 10:03 claude\n202 1 2048 00:01 node dev.js';
      await vi.advanceTimersByTimeAsync(3_000);
      await stopped;
      expect(sent.map(([, signal]) => signal)).not.toContain('SIGKILL');
    });

    it('ends only what outlived the session', async () => {
      const started = await systemHealthService.sessionProcesses('t1');
      running = new Set([201, 202]);
      listing.ps = '201 1 2048 05:02 zsh -c dev\n202 201 2048 05:02 node dev.js';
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

    it('samples again at once for a watch that joins one taken without command lines', async () => {
      const letGo = holdPs();
      settings(false, true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(listing.reads).toEqual(['pid=,ppid=,rss=']);
      const reports = watch();
      await vi.advanceTimersByTimeAsync(100);
      await letGo();
      expect(reports).toHaveLength(1);
      expect(listing.reads).toHaveLength(2);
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
