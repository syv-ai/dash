import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemReport } from '@shared/systemHealth';
import {
  noteTaskClaudeVersion,
  setInstalledClaudeVersion,
} from '@main/claudeContract/claudeVersions';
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
}));
const supervisor = vi.hoisted(() => ({ listed: true, rows: [] as object[] }));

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
  isJobRunning: (row: { pid?: number; state?: string }) =>
    row.pid !== undefined && row.state !== 'stopped',
  supervisorService: {
    getSessions: () => (supervisor.listed ? supervisor.rows : []),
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
    supervisor.listed = true;
    supervisor.rows = [{ id: 'job1', pid: 200, startedAt: 0, kind: 'background' }];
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
      supervisor.rows.push(
        { id: 'b', pid: 232, kind: 'background' },
        { pid: 242, kind: 'interactive' },
      );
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

  it("tells the version of the task's own session with a doubt about it, and the installed one otherwise", async () => {
    const versionOf = async (ps: string) => {
      const sent: DriftReport[] = [];
      installDriftReporter({ dir: null, send: (report) => sent.push(report) > 0 });
      listing.ps = ps;
      await vi.advanceTimersByTimeAsync(5_000);
      await systemHealthService.read();
      return sent.map((r) => [r.path, r.claudeVersion]);
    };
    setInstalledClaudeVersion('2.1.355');
    noteTaskClaudeVersion('t1', '2.1.353');
    const own = '190 1 1 10:00 claude relay\n200 190 1 10:00 claude bg-spare x';
    expect(await versionOf(own)).toEqual([['session-parent', '2.1.353']]);
    const other =
      '190 1 1 10:00 claude bg-pty-host x\n200 190 1 10:00 claude bg-spare x\n' +
      '300 1 1 10:00 claude overseer\n301 300 1 10:00 claude bg-pty-host x';
    expect(await versionOf(other)).toEqual([['pty-host-parent', '2.1.355']]);
  });

  it("leaves out another task's session under this one by the listing alone, not a person's own", async () => {
    listing.ps = [
      '190 1 1024 10:00 claude bg-pty-host x',
      '200 190 1024 10:00 claude bg-spare x',
      '201 200 1024 10:00 zsh',
      '202 201 1024 10:00 claude --model opus',
      '203 200 1024 10:00 zsh',
      '204 203 1024 10:00 claude --model opus',
    ].join('\n');
    supervisor.rows.push(
      { id: 'b', pid: 202, kind: 'background' },
      { pid: 204, kind: 'interactive' },
    );
    const [task] = (await systemHealthService.read()).tasks;
    expect(new Map(task!.processes.map((p) => [p.pid, p.processCount]))).toEqual(
      new Map([
        [201, 1],
        [203, 2],
      ]),
    );
  });

  it("reports a person's own session that does not read as Claude Code", async () => {
    const sent: DriftReport[] = [];
    installDriftReporter({ dir: null, send: (report) => sent.push(report) > 0 });
    listing.ps =
      '190 1 1 10:00 claude bg-pty-host x\n200 190 1 10:00 claude bg-spare x\n300 1 1 10:00 bun x';
    supervisor.rows.push({ pid: 300, kind: 'interactive' });
    await systemHealthService.read();
    expect(sent).toMatchObject([{ source: 'process-tree', path: 'listed-session' }]);
  });

  it('leaves out a session Claude Code lists as stopped, whatever pid it still has', async () => {
    supervisor.rows = [{ id: 'job1', pid: 200, startedAt: 0, state: 'stopped' }];
    expect((await systemHealthService.read()).tasks).toEqual([]);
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
