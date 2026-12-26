import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setFaultSink } from '@shared/caught';
import { errorParts } from '@shared/telemetry';
import { leftText, type LeftBehind, type SystemReport } from '@shared/systemHealth';
import {
  noteTaskClaudeVersion,
  setInstalledClaudeVersion,
} from '@main/claudeContract/claudeVersions';
import { installDriftReporter } from '@main/claudeContract/driftReporter';
import type { DriftReport } from '@main/claudeContract/types';
import { IpcError } from '@main/utils/errors';
import { taskTag } from '@main/utils/taskTag';
import { restartTree } from './helpers/restartTree';

const DATA = '/data/Dash';

const window = vi.hoisted(() => ({ onScreen: true }));
const broadcast = vi.hoisted(() => vi.fn());
/** Answers `ps`, once `hold` settles when there is one; null fails it. A line here is a
 *  process's pid, parent, KiB, age and command. */
const listing = vi.hoisted(() => ({
  ps: null as string | null,
  reads: [] as string[],
  hold: null as Promise<void> | null,
  /** How many of the next reads fail. */
  failures: 0,
  /** Whether this process is in it. */
  whole: true,
  /** The only pids it lists; null for every line. */
  running: null as ReadonlySet<number> | null,
  zombies: new Set<number>(),
  /** Those that lead a kernel session. */
  leaders: new Set<number>(),
  /** The process group, and on Linux the kernel session, of those whose parent doesn't tell it. */
  born: new Map<number, number>(),
  footprints: '',
  /** What reading the footprints fails with, if it does. */
  footprintsError: null as Error | null,
  /** The task each process names in its environment, and how often that was read. */
  tags: new Map<number, string>(),
  tagReads: 0,
  /** What reading them fails with, if it does. */
  tagsError: null as Error | null,
  /** What happens while they are read. */
  duringTags: null as (() => void) | null,
  /** The port each pid listens on, and how often that was read. */
  ports: new Map<number, number>(),
  portReads: 0,
  /** When the ages in `ps` were read. */
  at: 0,
}));
const supervisor = vi.hoisted(() => ({
  listed: true,
  /** The rows Dash last read, and what Claude Code answers now; null fails it. */
  last: [] as object[],
  now: [] as object[] | null,
  failure: new Error('claude timed out'),
}));
const inDefaultHome = vi.hoisted(
  () => (rows: object[]) => rows.map((row) => ({ home: 'default', ...row })),
);
/** When a process of that age in `listing.ps` started. */
const startOf = (age: string): number => {
  const [seconds = 0, minutes = 0, hours = 0] = age.split(':').map(Number).reverse();
  return Math.floor(listing.at / 1000) * 1000 - ((hours * 60 + minutes) * 60 + seconds) * 1000;
};
/** `listing.ps` as `ps` prints it. */
const printed = (ps: string, columns: string): string => {
  const parents = new Map(
    ps.split('\n').map((line): [number, number] => {
      const [pid, ppid] = line.split(' ').map(Number);
      return [pid!, ppid!];
    }),
  );
  /** The leader it is under, or the topmost one listed, whose group it is in too. */
  const sessionOf = (pid: number): number => {
    if (listing.born.has(pid)) return listing.born.get(pid)!;
    const parent = parents.get(pid)!;
    return listing.leaders.has(pid) || !parents.has(parent) ? pid : sessionOf(parent);
  };
  const lines = ps.split('\n').flatMap((line) => {
    const [, pid, ppid, rssKb, age, command] = /^(\d+) (\d+) (\d+) ([\d:]+) (.*)$/.exec(line)!;
    if (listing.running && !listing.running.has(Number(pid))) return [];
    const state = listing.zombies.has(Number(pid)) ? 'Z' : 'S';
    const stat = listing.leaders.has(Number(pid)) ? `${state}s` : state;
    const [day, date, month, year, time] = new Date(startOf(age!))
      .toUTCString()
      .replace(',', '')
      .split(' ');
    const session = sessionOf(Number(pid));
    const ids = columns.includes('sid=') ? `${session} ${session}` : session;
    return `${pid} ${ppid} ${ids} ${stat} ${rssKb} ${day} ${month} ${date} ${time} ${year} ${command}`;
  });
  const self = `${process.pid} 1 S 0 Tue Dec  1 03:28:25 2026 Dash`;
  return (listing.whole && !ps.includes(`${process.pid} `) ? [...lines, self] : lines).join('\n');
};

const appEvents = vi.hoisted(() => new Map<string, () => void>());
vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: () => void) => void appEvents.set(event, listener),
    getAppMetrics: () => [],
    getPath: () => DATA,
    getVersion: () => '0.0.0-test',
  },
}));
// Linux's `/proc`: fake timers don't wait for a real read.
vi.mock('fs/promises', () => ({
  readFile: async (file: string): Promise<string | Buffer> => {
    const pid = /^\/proc\/(\d+)\/environ$/.exec(file)?.[1];
    if (!pid) return 'MemTotal: 16000000 kB\nMemAvailable: 8000000 kB\n';
    if (listing.tagsError) throw listing.tagsError;
    listing.duringTags?.();
    listing.tagReads += 1;
    const task = listing.tags.get(Number(pid));
    return Buffer.from(task ? `A=1\0DASH_TASK=${taskTag(DATA, task)}\0` : 'A=1\0');
  },
}));
vi.mock('@main/utils/appWindow', () => ({
  isAppOnScreen: () => window.onScreen,
  isAppFocused: () => window.onScreen,
  mainWindow: () => null,
  notifyDesktop: vi.fn(),
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast }));
const logged = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/devMemoryLog', () => ({
  devMemoryLog: { sample: logged, requestRenderer: async () => null },
}));
const capture = vi.hoisted(() => vi.fn());
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture } }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTasksWithSessions: () => [{ id: 't1', name: 'One', jobId: 'job1' }],
    // `shelved` is archived with a session that still runs.
    getTask: (id: string) => {
      if (id === 't1' || id === 'shelved') return { id, name: 'One', jobId: 'job1' };
      return id === 'old' ? { id, name: 'Old', archivedAt: '2026-12-01' } : undefined;
    },
    getProject: () => undefined,
  },
}));
vi.mock('@main/services/session', () => ({
  isJobRunning: (row?: { pid?: number; state?: string }) =>
    row?.pid !== undefined && row.state !== 'stopped',
  supervisorService: {
    getSessions: () => (supervisor.listed ? inDefaultHome(supervisor.last) : []),
    hasListed: () => supervisor.listed,
    unlistedHomes: () => 1,
    mayRun: (job: { id: string } | null) =>
      !supervisor.listed ||
      (supervisor.last as Array<{ id: string; state?: string }>).some(
        (r) => r.id === job?.id && r.state !== 'stopped',
      ),
    listAll: async () => {
      if (!supervisor.now) throw supervisor.failure;
      return inDefaultHome(supervisor.now);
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
    if (file === 'lsof' || file === 'ss') {
      listing.portReads += 1;
      const lines = [...listing.ports].map(([pid, port]) =>
        file === 'ss'
          ? `LISTEN 0 1 *:${port} *:* users:(("x",pid=${pid},fd=1))`
          : `p${pid}\nn*:${port}`,
      );
      return done(null, { stdout: lines.join('\n') });
    }
    if (args[1]?.includes('DASH_TASK')) {
      if (listing.tagsError) return done(listing.tagsError);
      listing.duringTags?.();
      listing.tagReads += 1;
      const lines = [...listing.tags].map(([pid, task]) => `${pid} ${taskTag(DATA, task)}`);
      return done(null, { stdout: lines.join('\n') });
    }
    if (file !== 'ps') return done(listing.footprintsError, { stdout: listing.footprints });
    listing.reads.push(args[2]!);
    const answer = () => {
      const columns = args[2]!;
      // macOS's `ps` fails on a column it doesn't know.
      if (process.platform === 'darwin' && columns.includes('sid=')) {
        return done(new Error('ps: sid: keyword not found'));
      }
      if (listing.failures > 0) listing.failures -= 1;
      else if (listing.ps !== null) return done(null, { stdout: printed(listing.ps, columns) });
      done(new Error('ps timed out'));
    };
    if (listing.hold) void listing.hold.then(answer);
    else answer();
  },
}));

import type { MainCounts } from '../memoryRecord';
import { HIDDEN_SAMPLE_MS, SAMPLE_MS, systemHealthService } from '../SystemHealthService';

/** `tree` for `listing.ps`: 1 MB a process, ten minutes old. */
const psOf = (tree: readonly { pid: number; ppid: number; command: string }[]) =>
  tree.map((r) => `${r.pid} ${r.ppid} 1024 10:00 ${r.command}`).join('\n');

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
    listing.failures = 0;
    listing.whole = true;
    listing.running = null;
    listing.zombies = new Set();
    listing.leaders = new Set();
    listing.born = new Map();
    listing.footprints = '';
    listing.footprintsError = null;
    listing.tags = new Map();
    listing.tagReads = 0;
    listing.tagsError = null;
    listing.duringTags = null;
    listing.ports = new Map();
    listing.portReads = 0;
    listing.at = Date.now();
    supervisor.listed = true;
    supervisor.last = [{ id: 'job1', pid: 200, startedAt: 0, kind: 'background' }];
    supervisor.now = supervisor.last;
    supervisor.failure = new Error('claude timed out');
    release = [];
    broadcast.mockClear();
    logged.mockClear();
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
    const drift = () => {
      const sent: DriftReport[] = [];
      installDriftReporter({ dir: null, send: (report) => sent.push(report) > 0 });
      return sent;
    };
    beforeEach(() => {
      listing.ps = psOf(restartTree);
      // The listing names other tasks' sessions, and nobody's, beside t1's.
      supervisor.last.push(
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

    it("reports once that a session's pid is not Claude Code's, with the task's version and not what it reads as", async () => {
      setInstalledClaudeVersion('2.1.355');
      noteTaskClaudeVersion('t1', '2.1.353');
      const sent = drift();
      listing.ps = '200 1 1024 10:00 vim x\n201 200 1024 10:00 sh';
      const reports = watch();
      await vi.advanceTimersByTimeAsync(SAMPLE_MS);
      expect(reports.map((r) => r.tasks[0]!.processes)).toEqual([[], []]);
      expect(sent).toEqual([
        {
          source: 'process-tree',
          kind: 'unparseable-output',
          path: 'session',
          claudeVersion: '2.1.353',
        },
      ]);
    });
  });

  it("names a process left running in the icon's snapshot, with no watch", async () => {
    listing.ps = '200 1 1024 03:00:00 claude\n201 200 2097152 02:00:00 electron .';
    if (os === 'darwin') listing.footprints = `201 ${2 * 1024 ** 3}`;
    settings(true);
    await vi.advanceTimersByTimeAsync(10_000);
    const [, snapshot] = broadcast.mock.calls.find(([c]) => c === 'systemHealth:snapshot')!;
    expect(snapshot.tasks).toMatchObject([
      { taskId: 't1', leftRunning: [{ pid: 201, command: 'electron .', ageSec: 7_205 }] },
    ]);
  });

  describe('what runs on its own', () => {
    /** A task's with a session, an archived one's and a deleted one's, and one of nobody's. */
    const alone = [
      '200 1 1024 03:00:00 claude',
      '300 1 1024 20:00 python serve.py',
      '301 300 1024 20:00 sleep 9',
      '310 1 1024 02:00:00 node old.js',
      '320 1 1024 20:00 node gone.js',
      '330 1 1024 20:00 node mine.js',
    ].join('\n');
    const shown = () => {
      const [, snapshot] = broadcast.mock.calls
        .filter(([c]) => c === 'systemHealth:snapshot')
        .at(-1)!;
      return snapshot.tasks;
    };
    beforeEach(() => {
      listing.ps = alone;
      listing.tags = new Map([
        [300, 't1'],
        [310, 'old'],
        [320, 'gone'],
      ]);
      capture.mockClear();
    });

    it('is under its task in the snapshot, with the task archived or deleted too, and counted once for the day', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(shown()).toMatchObject([
        { taskId: 't1', bytes: 1024 ** 2, leftRunning: [{ pid: 300, processCount: 2 }] },
        { taskId: 'old', name: 'Old', archived: true, bytes: null, leftRunning: [{ pid: 310 }] },
        { taskId: 'gone', name: null, bytes: null, leftRunning: [{ pid: 320 }] },
      ]);
      expect(capture.mock.calls).toEqual([
        ['left_processes_found', { count: '2_3', tasks: '2_3', oldest: '1h_4h' }],
      ]);
    });

    it('is asked of the system at most every 45 seconds, while the popover samples every 5', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const first = listing.tagReads;
      systemHealthService.setLive(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(snapshots()).toBeGreaterThan(3);
      expect(listing.tagReads).toBe(first);
      expect(shown()).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(SAMPLE_MS);
      expect(listing.tagReads).toBe(first * 2);
    });

    it('shows its ports, read once as the popover opens and for each dashctl reading', async () => {
      listing.ports = new Map([[301, 8080]]);
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(listing.portReads).toBe(0);
      systemHealthService.setLive(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(listing.portReads).toBe(1);
      expect(shown()[0].leftRunning).toMatchObject([{ pid: 300, ports: [8080] }]);
      systemHealthService.setLive(false);
      const [task] = (await systemHealthService.read()).tasks;
      expect(task!.processes).toMatchObject([{ pid: 300, ports: [8080] }]);
      expect(listing.portReads).toBe(2);
    });

    it('is not forgotten over one ps that fails', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      systemHealthService.setLive(true);
      listing.ps = null;
      await vi.advanceTimersByTimeAsync(SAMPLE_MS);
      listing.ps = alone;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(shown()).toHaveLength(3);
    });

    it('is not read for the memory log, which says nothing of it', async () => {
      systemHealthService.startMemoryLog(() => ({}) as MainCounts);
      await vi.advanceTimersByTimeAsync(61_000);
      systemHealthService.stop();
      expect(logged).toHaveBeenCalledOnce();
      expect(listing.tagReads).toBe(0);
    });

    it('is not another program on its pid, by a tag read before', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      listing.ps = alone.replace('300 1 1024 20:00 python', '300 1 1024 15:00 vim');
      systemHealthService.setLive(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(shown()[0]).toMatchObject({ taskId: 't1', leftRunning: [] });
    });

    it('is what it was last known to be when the tags cannot be read, and a fault is told once', async () => {
      const faults: string[] = [];
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setFaultSink((where) => void faults.push(where));
      await systemHealthService.read();
      listing.tagsError = Object.assign(new Error('x'), { code: 'EMFILE' });
      const reports = watch();
      await vi.advanceTimersByTimeAsync(SAMPLE_MS * 3);
      setFaultSink(null);
      expect(reports.length).toBeGreaterThan(2);
      for (const { tasks } of reports) {
        expect(tasks.map((t) => t.taskId)).toEqual(['t1', 'old', 'gone']);
      }
      // Once a run, and both platforms are in this one.
      expect(faults).toEqual(os === 'darwin' ? ['systemHealth.tags'] : []);
    });

    it('is nothing an archive or a delete ends', async () => {
      listing.ps = `${alone}\n201 200 2048 05:00 node app.js`;
      const started = await systemHealthService.sessionProcesses('t1');
      expect(started!.processes.map((p) => p.pid)).toEqual([201]);
    });
  });

  it('does not call what this Dash runs under left running, and still counts it', async () => {
    listing.ps = [
      '200 1 1024 03:00:00 claude',
      '201 200 2097152 02:00:00 pnpm dev',
      `${process.pid} 201 1024 02:00:00 Dash`,
      '202 200 2097152 02:00:00 electron .',
    ].join('\n');
    if (os === 'darwin') listing.footprints = `201 ${2 * 1024 ** 3}\n202 ${2 * 1024 ** 3}`;
    const [task] = (await systemHealthService.read()).tasks;
    const flags = task!.processes.map((p): [number, boolean] => [p.pid, p.leftRunning]);
    expect(new Map(flags)).toEqual(
      new Map([
        [201, false],
        [202, true],
      ]),
    );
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
    supervisor.last.push(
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

  it.runIf(os === 'darwin')(
    'reports a fault in reading footprints once, after a timeout too',
    async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const sink = vi.fn();
      setFaultSink(sink);
      release.push(() => setFaultSink(null));
      const fails = async (code: string) => {
        listing.footprintsError = Object.assign(new Error(code), { code });
        await vi.advanceTimersByTimeAsync(SAMPLE_MS);
      };
      watch();
      await fails('ETIMEDOUT');
      expect(sink).not.toHaveBeenCalled();
      await fails('EACCES');
      await fails('EACCES');
      expect(sink.mock.calls.map(([where]) => where)).toEqual(['systemHealth.footprints']);
    },
  );

  it('leaves out a session Claude Code lists as stopped, whatever pid it still has', async () => {
    supervisor.last = [
      { id: 'job1', kind: 'background', pid: 200, startedAt: 0, state: 'stopped' },
    ];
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
    const signalled = () => sent.map(([pid]) => pid);
    const SESSION = [
      '190 1 1024 10:00 claude bg-pty-host --bg-pty-host /tmp/a.sock',
      '200 190 1024 10:00 claude bg-spare --bg-spare /tmp/b.sock',
    ];
    /** `ps` lists these lines from now on, all of them running. */
    const list = (...lines: string[]) => {
      listing.ps = lines.join('\n');
      for (const line of lines) running.add(Number(line.split(' ')[0]));
    };
    const stop = (pid: number, age = '05:00', taskId = 't1', detached = false) =>
      systemHealthService.stopProcess({ taskId, pid, startedAt: startOf(age), detached });
    /** `ending`, once the graces it waits out have passed. */
    const outcome = async <T>(ending: Promise<T>): Promise<T | Error> => {
      const settled = ending.catch((err: Error) => err);
      await vi.advanceTimersByTimeAsync(6_000);
      return settled;
    };
    const STOPPED = { kind: 'stopped', apart: [] };
    const APART = 'It runs in its own session and may be another Claude Code session.';
    const UNCHECKED = 'Dash could not check what still runs.';
    const messageOf = (result: unknown) => (result instanceof Error ? result.message : result);

    beforeEach(() => {
      running = new Set();
      listing.running = running;
      list(
        ...SESSION,
        '201 200 2048 05:00 zsh -c dev',
        '202 201 2048 05:00 node dev.js',
        '203 200 2048 05:00 node mcp.js',
      );
      stubborn = new Set();
      foreign = new Set();
      sent = [];
      vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
        if (!running.has(pid)) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        if (foreign.has(pid)) throw Object.assign(new Error('not yours'), { code: 'EPERM' });
        sent.push([pid, String(signal)]);
        if (signal === 'SIGKILL' || !stubborn.has(pid)) running.delete(pid);
        return true;
      });
    });

    it('stops a process a task started with what is under it, and samples again', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const before = snapshots();
      const stopped = stop(201);
      await vi.advanceTimersByTimeAsync(300);
      await expect(stopped).resolves.toEqual(STOPPED);
      expect(sent).toEqual([
        [202, 'SIGTERM'],
        [201, 'SIGTERM'],
      ]);
      await vi.advanceTimersByTimeAsync(0);
      expect(snapshots()).toBe(before + 1);
    });

    describe('of what runs on its own', () => {
      const ALONE = [
        '300 1 2048 20:00 python serve.py',
        '301 300 2048 20:00 sleep 9',
        '310 1 2048 20:00 node other.js',
      ];
      const stopAlone = (taskId = 't1', pid = 300) => stop(pid, '20:00', taskId, true);
      const counted = () =>
        capture.mock.calls.filter(([e]) => e === 'left_process_stopped').map(([, p]) => p);
      beforeEach(() => {
        list(...listing.ps!.split('\n'), ...ALONE);
        listing.tags = new Map([
          [300, 't1'],
          [310, 'gone'],
        ]);
        // As a server started with `detached: true` does.
        listing.leaders = new Set([300]);
        capture.mockClear();
      });

      it('stops it with what is under it, and nothing of the session', async () => {
        expect(await outcome(stopAlone())).toEqual(STOPPED);
        expect(sent).toEqual([
          [301, 'SIGTERM'],
          [300, 'SIGTERM'],
        ]);
        expect(counted()).toEqual([{ found: 'by_tag', task_state: 'running', outcome: 'stopped' }]);
      });

      it('stops a deleted task’s, with no session to ask', async () => {
        supervisor.now = [];
        expect(await outcome(stopAlone('gone', 310))).toEqual(STOPPED);
        expect(signalled()).toEqual([310]);
        expect(counted()).toEqual([{ found: 'by_tag', task_state: 'deleted', outcome: 'stopped' }]);
      });

      it.each([
        ['whose tag names another task by now', () => listing.tags.set(300, 'other')],
        ['that shows no tag any more', () => listing.tags.delete(300)],
      ])('refuses one %s', async (_what, change) => {
        change();
        await expect(stopAlone()).rejects.toThrow('can no longer tell');
        expect(sent).toEqual([]);
        expect(counted()).toMatchObject([{ outcome: 'failed' }]);
      });

      it('refuses one that a session in a terminal runs under, before it signals any', async () => {
        list(...listing.ps!.split('\n'), '302 300 2048 20:00 zsh', '303 302 2048 20:00 claude');
        // The terminal's shell leads a kernel session, so it would not be signalled itself.
        listing.leaders.add(302);
        supervisor.now = [...supervisor.now!, { kind: 'interactive', pid: 303 }];
        await expect(stopAlone()).rejects.toThrow('A Claude Code session runs under this');
        expect(sent).toEqual([]);
      });

      describe('that is, or runs, an app', () => {
        const APP = '/Applications/Docker.app/Contents/MacOS/com.docker.backend';
        const pids = (signal: string) => sent.filter(([, s]) => s === signal).map(([pid]) => pid);

        it('asks it to quit, and says so when it goes on', async () => {
          list(...SESSION, `300 1 2048 20:00 ${APP}`, '301 300 2048 20:00 helper');
          stubborn = new Set([300, 301]);
          expect(await outcome(stopAlone())).toEqual({
            kind: 'still-running',
            left: {
              processes: [{ pid: 300, command: APP }],
              reason: 'It was asked to quit and is still running.',
            },
          });
          // Its helper may be the window with the unsaved text.
          expect(sent).toEqual([[300, 'SIGTERM']]);
          expect(counted()).toMatchObject([{ outcome: 'failed' }]);
        });

        it('asks what it had started once it has quit, and kills none of it, new ones neither', async () => {
          list(...SESSION, `300 1 2048 20:00 ${APP}`, '301 300 2048 20:00 helper');
          stubborn = new Set([301]);
          const stopping = stopAlone();
          await vi.advanceTimersByTimeAsync(1_000);
          expect(sent).toEqual([[300, 'SIGTERM']]);
          list(...SESSION, '301 1 2048 20:00 helper', '305 301 2048 00:00 late');
          expect(await outcome(stopping)).toMatchObject({
            kind: 'still-running',
            left: { processes: [{ pid: 301 }] },
          });
          expect(sent).toEqual([
            [300, 'SIGTERM'],
            [301, 'SIGTERM'],
          ]);
        });

        it('asks an app under one that has quit, and not what that one holds', async () => {
          list(
            ...SESSION,
            `300 1 2048 20:00 ${APP}`,
            '301 300 2048 20:00 /Applications/Safari.app/Contents/MacOS/Safari',
            '302 301 2048 20:00 window',
          );
          stubborn = new Set([301, 302]);
          expect(await outcome(stopAlone())).toMatchObject({
            kind: 'still-running',
            left: { processes: [{ pid: 301 }] },
          });
          expect(sent).toEqual([
            [300, 'SIGTERM'],
            [301, 'SIGTERM'],
          ]);
        });

        it('kills what started it, and what it had started not even once it has quit', async () => {
          list(
            ...SESSION,
            '300 1 2048 20:00 node run.js',
            `301 300 2048 20:00 ${APP}`,
            '302 301 2048 20:00 helper',
          );
          stubborn = new Set([300, 302]);
          expect(await outcome(stopAlone())).toMatchObject({
            kind: 'still-running',
            left: { processes: [{ pid: 302 }] },
          });
          expect(pids('SIGKILL')).toEqual([300]);
        });
      });

      it('takes one for ended whose pid another program got while the tags were read', async () => {
        listing.duringTags = () =>
          list(
            ...listing.ps!.replace('300 1 2048 20:00 python', '300 1 2048 00:00 vim').split('\n'),
          );
        await expect(stopAlone()).resolves.toEqual({ kind: 'already-ended' });
        expect(sent).toEqual([]);
      });

      it('refuses when the tags cannot be read, whatever was read before', async () => {
        await systemHealthService.read();
        listing.tagsError = Object.assign(new Error('x'), { code: 'ETIMEDOUT' });
        await expect(stopAlone()).rejects.toThrow('could not read which task');
        expect(sent).toEqual([]);
      });

      it('takes neither for the other: the person was asked by how it was shown', async () => {
        listing.tags.set(201, 't1');
        await expect(stop(201, '05:00', 't1', true)).rejects.toThrow('can no longer tell');
        await expect(stop(300, '20:00')).rejects.toThrow('no longer the task');
        expect(sent).toEqual([]);
      });

      it('is told of by an archive or a delete, which ends it neither with a session nor without', async () => {
        const OWN = 'It runs on its own: stop it in System health.';
        const started = (await systemHealthService.sessionProcesses('t1'))!;
        running.delete(200);
        supervisor.now = [];
        const left = (await outcome(systemHealthService.endSurvivors(started))) as LeftBehind;
        expect(left).toEqual({
          processes: [{ pid: 300, command: 'python serve.py' }],
          reason: OWN,
        });
        expect(new Set(signalled())).toEqual(new Set([201, 202, 203]));

        sent = [];
        const asleep = (await systemHealthService.sessionProcesses('t1'))!;
        expect(await outcome(systemHealthService.endSurvivors(asleep))).toEqual(left);
        expect(sent).toEqual([]);
      });
    });

    it.each([
      ['the session', 200, '10:00'],
      ['a process below the direct child', 202, '05:00'],
    ])('refuses %s, and signals nothing', async (_what, pid, age) => {
      await expect(stop(pid, age)).rejects.toThrow('no longer the task');
      expect(sent).toEqual([]);
    });

    it('tells a process that has ended from a session that does not run', async () => {
      await expect(stop(999)).resolves.toEqual({ kind: 'already-ended' });
      await expect(stop(201, '05:00', 't2')).resolves.toEqual({ kind: 'no-session' });
      supervisor.now = [{ id: 'job1', kind: 'background', pid: 200, state: 'stopped' }];
      await expect(stop(201)).resolves.toEqual({ kind: 'no-session' });
      supervisor.now = [{ id: 'other', kind: 'background', pid: 200 }];
      await expect(stop(201)).resolves.toEqual({ kind: 'no-session' });
      supervisor.now = [];
      await expect(stop(201)).resolves.toEqual({ kind: 'no-session' });
      expect(sent).toEqual([]);
    });

    it('takes a process on the same pid that started at another time for one that ended', async () => {
      list(...SESSION, '201 200 2048 04:00 node other.js');
      await expect(stop(201)).resolves.toEqual({ kind: 'already-ended' });
      expect(sent).toEqual([]);
    });

    it("goes by the session's pid as Claude Code lists it now", async () => {
      supervisor.now = [{ id: 'job1', kind: 'background', pid: 300 }];
      list(
        ...listing.ps!.split('\n'),
        '290 1 1024 00:30 claude bg-pty-host x',
        '300 290 1024 00:30 claude bg-spare x',
        '301 300 1024 00:20 node new.js',
      );
      await expect(stop(201)).rejects.toThrow('no longer the task');
      const started = await systemHealthService.sessionProcesses('t1');
      expect(started!.processes.map((p) => p.pid)).toEqual([301]);
      expect(sent).toEqual([]);
    });

    it.each([
      ['Claude Code does not answer', () => void (supervisor.now = null)],
      [
        "the session's pid is another program's",
        () => list('190 1 1 00:03 zsh', '200 190 1 00:03 vim x', '201 200 1 05:00 sh'),
      ],
      ['ps gives half a listing', () => void (listing.whole = false)],
      ['ps fails twice', () => void (listing.failures = 2)],
    ])('signals nothing and throws when %s', async (_what, given) => {
      given();
      await expect(stop(201)).rejects.toMatchObject({ name: 'IpcError' });
      given();
      await expect(systemHealthService.sessionProcesses('t1')).rejects.toThrow('Dash could not');
      expect(sent).toEqual([]);
    });

    it('names the account whose sessions were not listed to the person, and in no error report', async () => {
      supervisor.now = null;
      supervisor.failure = new IpcError('No sessions of the account Acme', 'UNAVAILABLE', {
        cause: new RangeError('a fault'),
      });
      const reported: unknown[] = [];
      setFaultSink((where, error) => reported.push(where, errorParts(error)));
      await expect(systemHealthService.sessionProcesses('t1')).rejects.toThrow(/account Acme/);
      setFaultSink(null);
      expect(reported[0]).toBe('systemHealth.sessions');
      expect(JSON.stringify(reported)).not.toContain('Acme');
    });

    it('has nothing to say of a task that was asleep when Claude Code does not answer', async () => {
      supervisor.now = null;
      for (const last of [[], [{ id: 'job1', kind: 'background', state: 'stopped' }]]) {
        supervisor.last = last;
        await expect(systemHealthService.sessionProcesses('t1')).resolves.toBeNull();
      }
    });

    it('does not take a task for asleep before Claude Code has listed its sessions', async () => {
      supervisor.now = null;
      supervisor.listed = false;
      await expect(systemHealthService.sessionProcesses('t1')).rejects.toThrow('Dash could not');
    });

    it('adds what a later reading finds to the first, whose own it keeps', async () => {
      const first = (await systemHealthService.sessionProcesses('t1'))!;
      // 201 has ended, 203's pid is another's, and 202 leads a kernel session by now.
      running.delete(201);
      list(
        ...SESSION,
        '202 200 2048 05:00 node dev.js',
        '203 200 2048 00:01 node new.js',
        '204 203 2048 00:01 vite',
      );
      listing.leaders = new Set([202, 204]);
      const both = (await systemHealthService.sessionProcesses('t1', first))!;
      expect(both.processes.map((p) => [p.pid, p.command])).toEqual([
        [201, 'zsh -c dev'],
        [202, 'node dev.js'],
        [203, 'node mcp.js'],
        [203, 'node new.js'],
      ]);
      expect(both.processes[1]!.leadsSession).toBe(false);
      expect(both.apart.map((p) => p.pid)).toEqual([204]);
      supervisor.now = [];
      expect(await systemHealthService.sessionProcesses('t1', both)).toBe(both);
    });

    it('reads the processes once more when ps fails', async () => {
      listing.failures = 1;
      expect((await systemHealthService.sessionProcesses('t1'))!.processes).toHaveLength(3);
    });

    it('never ends the Dash that runs under a task, nor what that Dash runs on', async () => {
      list(
        ...listing.ps!.split('\n'),
        `${process.pid} 202 1024 04:00 Dash`,
        '205 201 1024 04:30 vite',
      );
      await expect(stop(201)).rejects.toThrow('Dash itself runs');
      const started = await systemHealthService.sessionProcesses('t1');
      expect(started!.processes.map((p) => p.pid)).toEqual([203]);
      expect(started!.apart).toEqual([]);
      expect(sent).toEqual([]);
    });

    it('reads the processes of an archived task whose session still runs', async () => {
      expect((await systemHealthService.sessionProcesses('shelved'))!.processes).toHaveLength(3);
    });

    it("says so when one still runs after the grace, as another user's does", async () => {
      foreign.add(202);
      expect(messageOf(await outcome(stop(201)))).toBe(
        'node dev.js (pid 202). Dash could not end it.',
      );
      expect(sent).toEqual([[201, 'SIGTERM']]);
    });

    it('kills nothing when it cannot list what is left', async () => {
      stubborn.add(202);
      const stopped = outcome(stop(201));
      await vi.advanceTimersByTimeAsync(1_000);
      listing.failures = 2;
      expect(messageOf(await stopped)).toContain('could not list');
      expect(sent).not.toContainEqual([202, 'SIGKILL']);
    });

    it('samples again when the sample in flight was taken before the stop', async () => {
      settings(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const letGo = holdPs();
      systemHealthService.setLive(true);
      await vi.advanceTimersByTimeAsync(0);
      const before = snapshots();
      listing.hold = null;
      const stopped = stop(201);
      await vi.advanceTimersByTimeAsync(300);
      await stopped;
      await letGo();
      await vi.advanceTimersByTimeAsync(0);
      expect(snapshots()).toBe(before + 2);
    });

    it('kills one that ignores SIGTERM, though its parent is gone and its title changed', async () => {
      stubborn.add(202);
      const stopped = outcome(stop(201));
      await vi.advanceTimersByTimeAsync(1_000);
      list(...SESSION, '202 1 2048 05:00 renamed on SIGTERM');
      expect(sent).not.toContainEqual([202, 'SIGKILL']);
      expect(await stopped).toEqual(STOPPED);
      expect(sent.at(-1)).toEqual([202, 'SIGKILL']);
    });

    it.each([
      ['a pid another process took during the grace', '202 1 2048 00:01 node dev.js', STOPPED],
      [
        "one that became Claude Code's supervisor during it",
        '202 1 2048 05:00 claude daemon run',
        'claude daemon run (pid 202). Dash could not end it.',
      ],
    ])('kills nothing on %s', async (_what, line, result) => {
      stubborn.add(202);
      const stopped = outcome(stop(201));
      await vi.advanceTimersByTimeAsync(1_000);
      list(...SESSION, line);
      expect(messageOf(await stopped)).toEqual(result);
      expect(sent.map(([, signal]) => signal)).not.toContain('SIGKILL');
    });

    it('kills nothing that has come to lead a kernel session during the grace, whatever it is called', async () => {
      stubborn.add(202);
      const stopped = outcome(stop(201));
      await vi.advanceTimersByTimeAsync(1_000);
      listing.leaders.add(202);
      expect(messageOf(await stopped)).toBe('node dev.js (pid 202). Dash could not end it.');
      expect(sent.map(([, signal]) => signal)).not.toContain('SIGKILL');
    });

    it('kills also what one that ignores SIGTERM started during the grace, and names that when it goes on', async () => {
      const LATER = ['250 202 2048 00:00 node late.js', '251 250 2048 00:00 node later.js'];
      for (const cannot of [[], [250]]) {
        sent = [];
        stubborn = new Set([202]);
        foreign = new Set(cannot);
        list(...SESSION, '201 200 2048 05:00 zsh -c dev', '202 201 2048 05:00 node dev.js');
        setTimeout(() => list(...SESSION, '202 1 2048 05:00 node dev.js', ...LATER), 1_000);
        expect(messageOf(await outcome(stop(201)))).toEqual(
          cannot.length > 0 ? 'node late.js (pid 250). Dash could not end it.' : STOPPED,
        );
        expect(sent.slice(2)).toEqual(
          [251, 250, 202].filter((pid) => !foreign.has(pid)).map((pid) => [pid, 'SIGKILL']),
        );
      }
    });

    it('leaves what that one started detached during the grace, and names it', async () => {
      stubborn.add(202);
      setTimeout(() => {
        list(...SESSION, '202 1 2048 05:00 node dev.js', '250 202 2048 00:00 vite');
        listing.leaders = new Set([250]);
      }, 1_000);
      expect(await outcome(stop(201))).toEqual({
        kind: 'stopped',
        apart: [{ pid: 250, command: 'vite' }],
      });
      expect(signalled()).not.toContain(250);
    });

    it.each([
      ['as it was asked to', 100],
      ['as it was killed', 3_100],
    ])('says so when one started another %s, which moved to pid 1', async (_what, at) => {
      if (at > 3_000) stubborn.add(202);
      // In the group of 201, which has ended, with a child, as another of its session's is not.
      setTimeout(() => {
        list(
          ...SESSION,
          '203 200 2048 05:00 node mcp.js',
          '250 1 2048 00:00 node late.js',
          '251 250 2048 00:00 node later.js',
          '252 200 2048 00:00 node new.js',
        );
        listing.born = new Map([[250, 190]]);
      }, at);
      expect(messageOf(await outcome(stop(201)))).toBe(
        'node late.js (pid 250). Dash could not end it.',
      );
      expect(signalled()).not.toContain(250);
    });

    it('does not name a clean-up that one started as it ended, and that ends by itself', async () => {
      setTimeout(() => {
        list(...SESSION, '250 1 2048 00:00 rm -rf tmp');
        listing.born = new Map([[250, 190]]);
      }, 100);
      setTimeout(() => running.delete(250), 400);
      expect(await outcome(stop(201))).toEqual(STOPPED);
    });

    it('names once what would not end and has come to lead a kernel session under its parent', async () => {
      stubborn = new Set([201, 202]);
      setTimeout(() => listing.leaders.add(202), 1_000);
      expect(messageOf(await outcome(stop(201)))).toBe(
        'node dev.js (pid 202). Dash could not end it.',
      );
    });

    it.runIf(os === 'linux')(
      "leaves another session's orphan that a subreaper of the task took in, and names it",
      async () => {
        list(
          ...listing.ps!.split('\n'),
          '250 202 2048 04:00 node b.js',
          '251 202 2048 04:00 node c.js',
        );
        listing.born = new Map([[250, 900]]);
        expect(await outcome(stop(201))).toEqual({
          kind: 'stopped',
          apart: [{ pid: 250, command: 'node b.js' }],
        });
        expect(new Set(signalled())).toEqual(new Set([251, 202, 201]));
      },
    );

    describe('with something the process started detached', () => {
      beforeEach(() => {
        list(...listing.ps!.split('\n'), '204 202 2048 04:00 vite', '205 204 2048 04:00 esbuild');
        listing.leaders = new Set([201, 204]);
      });

      const VITE = { pid: 204, command: 'vite' };

      it('leaves it with what is under it, and names the topmost', async () => {
        expect(await outcome(stop(201))).toEqual({ kind: 'stopped', apart: [VITE] });
        expect(signalled()).toEqual([202, 201]);
      });

      it('does not name what ends by itself, as a terminal does with its Dash', async () => {
        // Past the first look, within the grace.
        setTimeout(() => [204, 205].forEach((pid) => running.delete(pid)), 600);
        expect(await outcome(stop(201))).toEqual(STOPPED);
      });

      it('names what goes on under it when the topmost ends by itself', async () => {
        setTimeout(() => {
          running.delete(204);
          list(...SESSION, '205 1 2048 04:00 esbuild');
        }, 600);
        expect(await outcome(stop(201))).toMatchObject({ apart: [{ pid: 205 }] });
      });

      it('names it also when the process itself would not end', async () => {
        foreign.add(202);
        expect(messageOf(await outcome(stop(201)))).toBe(
          'node dev.js (pid 202), vite (pid 204). Dash could not end pid 202. Pid 204 runs in its own session and may be another Claude Code session.',
        );
      });

      it('does not name it once a session Claude Code runs is under it', async () => {
        supervisor.now = [
          { id: 'job1', kind: 'background', pid: 200 },
          { id: 'b', kind: 'background', pid: 206 },
        ];
        setTimeout(() => list(...listing.ps!.split('\n'), '206 205 1 00:00 x y'), 600);
        expect(await outcome(stop(201))).toEqual(STOPPED);
      });

      it('shows its command without its secrets', async () => {
        list(...SESSION, '201 200 1 05:00 zsh', '204 201 1 04:00 vite --token abc');
        expect(await outcome(stop(201))).toMatchObject({
          apart: [{ command: 'vite --token ***' }],
        });
      });
    });

    it('takes a zombie for ended: its parent has not asked how it ended', async () => {
      stubborn.add(202);
      const stopped = outcome(stop(201));
      await vi.advanceTimersByTimeAsync(100);
      listing.zombies.add(202);
      expect(await stopped).toEqual(STOPPED);
      expect(sent.map(([, signal]) => signal)).not.toContain('SIGKILL');
    });

    describe("with a person's own claude in a shell the task started", () => {
      beforeEach(() => {
        list(
          ...SESSION,
          '201 200 2048 05:00 zsh',
          '202 201 2048 05:00 claude --model opus',
          '204 202 2048 05:00 node mcp.js',
          '205 201 2048 05:00 node dev.js',
          '206 200 2048 05:00 claude',
          '207 206 2048 05:00 node mcp.js',
        );
        running.delete(203);
      });
      it.each([
        ['running', { kind: 'interactive' }],
        ['listed as stopped, with its pid', { kind: 'interactive', state: 'stopped' }],
        ['a background one listed as stopped', { kind: 'background', state: 'stopped' }],
      ])('signals neither it nor what is under it: %s', async (_what, row) => {
        supervisor.now = [
          { id: 'job1', kind: 'background', pid: 200 },
          { pid: 202, ...row },
          { pid: 206, ...row },
        ];
        const started = await systemHealthService.sessionProcesses('t1');
        expect(started!.processes.map((p) => p.pid)).toEqual([201, 205]);
        expect(started!.apart).toEqual([]);
        await expect(stop(206)).rejects.toThrow('a Claude Code session');
        expect(sent).toEqual([]);
        expect(await outcome(stop(201))).toEqual(STOPPED);
        expect(signalled()).toEqual([205, 201]);
      });
    });

    describe("with Claude Code's supervisor under a process of the task", () => {
      const OWN = [210, 211, 212, 213];
      /** The tree with these of Claude Code's names replaced by ones nobody knows. */
      const renamed = (...names: string[]) =>
        restartTree.map((r) =>
          names.some((name) => r.pid !== 200 && r.command.includes(`claude ${name}`))
            ? { ...r, command: 'x y' }
            : r,
        );
      const NEW_NAMES = renamed('daemon', 'bg-pty-host', 'bg-spare', 'attach');
      const LISTED = [200, 232];
      type Named = Array<{ pid: number; command: string }>;
      /** The tree, the sessions Claude Code lists, and what is named of it once `210` is stopped:
       *  the attach client alone, and only where nothing tells whose it is. */
      const TREES: Array<[string, typeof restartTree, number[], Named]> = [
        ['as Claude Code names them', restartTree, LISTED, []],
        ['with the pty hosts renamed', renamed('bg-pty-host'), LISTED, []],
        ['with every name new', NEW_NAMES, LISTED, []],
        [
          'with every name new and only its own listed',
          NEW_NAMES,
          [200],
          [{ pid: 220, command: 'x y' }],
        ],
      ];
      beforeEach(() => {
        listing.leaders = new Set(restartTree.filter((r) => r.leadsSession).map((r) => r.pid));
      });
      const restart = (tree: typeof restartTree, listed: number[]) => {
        supervisor.now = listed.map((pid) => ({
          id: pid === 200 ? 'job1' : 'b',
          kind: 'background',
          pid,
        }));
        listing.ps = null;
        running.clear();
        list(...psOf(tree).split('\n'));
      };

      it.each(TREES)(
        "stops the process and nothing of Claude Code's, %s",
        async (_what, tree, listed, apart) => {
          restart(tree, listed);
          expect(await outcome(stop(210, '10:00'))).toEqual({ kind: 'stopped', apart });
          expect(new Set(signalled())).toEqual(new Set(OWN));
        },
      );

      it.each(TREES)(
        'ends what the session left, and none of theirs, %s',
        async (_what, tree, listed, apart) => {
          restart(tree, listed);
          const started = await systemHealthService.sessionProcesses('t1');
          expect(new Set(started!.processes.map((p) => p.pid))).toEqual(new Set([...OWN, 260]));
          running.delete(200);
          expect(await outcome(systemHealthService.endSurvivors(started!))).toEqual(
            apart.length > 0 ? { processes: apart, reason: APART } : null,
          );
          expect(new Set(signalled())).toEqual(new Set([...OWN, 260]));
        },
      );
    });

    describe('what outlived the session', () => {
      let started: Awaited<ReturnType<typeof systemHealthService.sessionProcesses>>;
      beforeEach(async () => {
        started = await systemHealthService.sessionProcesses('t1');
        running.clear();
      });
      const endAll = async () => {
        const left = await outcome(systemHealthService.endSurvivors(started!));
        if (left instanceof Error) throw left;
        return left;
      };
      const end = async () => {
        const left = await endAll();
        return left ? leftText(left) : undefined;
      };

      it('is ended, with what it started since, each process before its parent', async () => {
        list(
          '201 1 2048 05:00 zsh -c dev',
          '202 201 2048 05:00 node dev.js',
          '250 202 2048 00:01 node worker.js',
        );
        // The last job may be gone from the listing with the task.
        supervisor.now = [];
        expect(await end()).toBeUndefined();
        expect(signalled()).toEqual([250, 202, 201]);
      });

      it('is nothing when all of it ended, a zombie and a later process on its pid too', async () => {
        list('202 200 0 05:00 (node)', '203 1 2048 00:01 node other.js');
        listing.zombies.add(202);
        supervisor.now = null;
        expect(await end()).toBeUndefined();
        expect(sent).toEqual([]);
      });

      it('spares a supervisor it has become the parent of, and one it has become', async () => {
        list(
          '201 1 2048 05:00 zsh -c dev',
          '240 201 2048 00:02 claude daemon run',
          '241 240 2048 00:02 claude bg-pty-host x',
          '202 1 2048 05:00 claude daemon run',
          '203 1 2048 05:00 claude -p x',
          '260 203 2048 00:01 node b.js',
        );
        // One it runs is a session by now, as only the listing tells: the person's own.
        supervisor.now = [{ pid: 203, kind: 'interactive' }];
        expect(await end()).toBeUndefined();
        expect(signalled()).toEqual([201]);
      });

      it('is spared, and named, when it has come to lead a kernel session since', async () => {
        list('201 1 2048 05:00 zsh -c dev', '202 201 2048 05:00 x y', '250 202 2048 00:01 x y');
        listing.leaders = new Set([202]);
        expect(await end()).toBe(`x y (pid 202). ${APART}`);
        expect(signalled()).toEqual([201]);
      });

      it.each([
        ['Claude Code cannot say which sessions run', () => void (supervisor.now = null), [201]],
        ['the processes cannot be listed at first', () => void (listing.failures = 2), [201]],
        ['they cannot be listed at all', () => void (listing.failures = 4), [201, 202, 203]],
      ])('is left alone when %s, and what is known to run named', async (_what, given, pids) => {
        list('201 1 2048 05:00 zsh -c dev', '203 1 2048 00:01 node other.js');
        given();
        const left = await endAll();
        expect(left!.processes.map((p) => p.pid)).toEqual(pids);
        expect(left!.reason).toBe(UNCHECKED);
        expect(sent).toEqual([]);
      });

      it('is named as last listed when the processes cannot be listed any more', async () => {
        list('201 1 2048 05:00 zsh -c dev');
        setTimeout(() => (listing.failures = 99), 100);
        expect(await end()).toBe(`zsh -c dev (pid 201). ${UNCHECKED}`);
      });

      it('is named by what it left to pid 1 when Claude Code does not answer, not by what has ended', async () => {
        list('250 1 2048 00:00 node late.js', '270 1 2048 00:00 claude bg-spare x');
        listing.born = new Map([
          [250, 190],
          [270, 190],
        ]);
        supervisor.now = null;
        expect(await endAll()).toEqual({
          reason: UNCHECKED,
          processes: [{ pid: 250, command: 'node late.js' }],
        });
      });

      it('is not one to look for once it leads a kernel session, when Claude Code does not answer', async () => {
        list('201 1 2048 05:00 zsh -c dev', '202 201 2048 05:00 x y');
        listing.leaders = new Set([202]);
        supervisor.now = null;
        expect(await end()).toBe(
          `zsh -c dev (pid 201), x y (pid 202). Pid 202 runs in its own session and may be another Claude Code session. ${UNCHECKED}`,
        );
      });

      it('is what still runs of it, signalled in nothing, for a session that would not stop', async () => {
        const lines = ['204 201 2048 04:00 vite', '205 204 2048 04:00 esbuild'];
        list(
          ...SESSION,
          '201 200 2048 05:00 zsh -c dev',
          '202 201 2048 05:00 node dev.js',
          ...lines,
        );
        listing.leaders = new Set([201, 204]);
        started = await systemHealthService.sessionProcesses('t1');
        running.delete(202);
        const names = async () =>
          (await systemHealthService.stillRunningOf(started!)).map((p) => [p.pid, p.command]);
        const known = [
          [201, 'zsh -c dev'],
          [204, 'vite'],
        ];
        expect(await names()).toEqual(known);
        listing.failures = 2;
        expect(await names()).toEqual([known[0], [202, 'node dev.js'], known[1]]);
        expect(sent).toEqual([]);
      });

      it('is named when it started and lost its parent between the two readings', async () => {
        list(...SESSION, '201 200 2048 05:00 zsh -c dev', '250 1 2048 00:00 node late.js');
        listing.born = new Map([[250, 190]]);
        started = await systemHealthService.sessionProcesses('t1', started);
        expect(started!.processes.map((p) => p.pid)).not.toContain(250);
        running.clear();
        list('250 1 2048 00:00 node late.js');
        expect(await end()).toBe('node late.js (pid 250). Dash could not end it.');
      });

      it('is ended when a subreaper took it in that also runs Claude Code, as systemd does on Linux', async () => {
        list(
          '1200 1 1024 10:00 /usr/lib/systemd/systemd --user',
          '230 1200 1024 10:00 claude daemon run',
          '231 230 1024 10:00 claude bg-pty-host x',
          '232 231 1024 10:00 claude bg-spare x',
          '240 1200 1024 10:00 claude bg-pty-host y',
          '241 240 1024 10:00 claude bg-spare y',
          '201 1200 2048 05:00 zsh -c dev',
          '202 1200 2048 05:00 node dev.js',
        );
        listing.leaders = new Set([1200, 230, 231, 232, 240, 241]);
        listing.born = new Map([
          [201, 190],
          [202, 190],
        ]);
        stubborn.add(202);
        supervisor.now = [232, 241].map((pid) => ({ id: `s${pid}`, kind: 'background', pid }));
        expect(await end()).toBeUndefined();
        expect(sent).toEqual([
          [201, 'SIGTERM'],
          [202, 'SIGTERM'],
          [202, 'SIGKILL'],
        ]);
      });

      it.each([
        ['with all the rest gone', []],
        ['beside what goes on', ['201 1 2048 05:00 zsh -c dev']],
      ])(
        'is named when it started after the reading and its parent ended, %s',
        async (_what, rest) => {
          // 250 is in the process group of what was noted; 270 is a session's, by its name.
          const late = ['250 1 2048 00:00 node late.js', '270 1 2048 00:00 claude bg-spare x'];
          list(...rest, ...late);
          listing.born = new Map([
            [250, 190],
            [270, 190],
          ]);
          expect(await endAll()).toEqual({
            reason: 'Dash could not end it.',
            processes: [{ pid: 250, command: 'node late.js' }],
          });
          expect(signalled()).toEqual(rest.length > 0 ? [201] : []);
        },
      );

      it('is named when it would not end', async () => {
        list('201 1 2048 05:00 zsh -c dev', '202 201 2048 05:00 node dev.js');
        foreign.add(202);
        expect(await endAll()).toEqual({
          reason: 'Dash could not end it.',
          processes: [{ pid: 202, command: 'node dev.js' }],
        });
      });

      it('is named, not ended, when it ran detached, also with all the rest gone', async () => {
        const lines = ['204 201 2048 04:00 vite', '205 204 2048 04:00 esbuild'];
        list(...SESSION, '201 200 2048 05:00 zsh -c dev', ...lines);
        listing.leaders = new Set([201, 204]);
        started = await systemHealthService.sessionProcesses('t1');
        running.clear();
        list('204 1 2048 04:00 vite', '205 204 2048 04:00 esbuild');
        expect(await end()).toBe(`vite (pid 204). ${APART}`);
        expect(sent).toEqual([]);
        supervisor.now = null;
        started = { ...started!, processes: [] };
        expect(await end()).toBe(`vite (pid 204). ${APART} ${UNCHECKED}`);
      });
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
    // Another config folder that never told its own holds nothing back.
    expect(reports[0]!.unlistedHomes).toBe(1);
    expect(broadcast).toHaveBeenLastCalledWith(
      'systemHealth:snapshot',
      expect.objectContaining({ unlistedHomes: 1 }),
    );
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
