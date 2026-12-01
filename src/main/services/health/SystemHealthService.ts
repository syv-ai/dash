import { execFile } from 'child_process';
import { readFile } from 'fs/promises';
import os from 'os';
import { promisify } from 'util';
import { app, BrowserWindow, Notification } from 'electron';
import { broadcast, sendTo } from '@main/utils/broadcast';
import { devMemoryLog } from '@main/utils/devMemoryLog';
import {
  BYTES_PER_GB,
  HEALTH_HISTORY_MS,
  HEALTH_HISTORY_POINTS,
  LIVE_SAMPLE_MS,
  HealthHistory,
  healthLevel,
  type HealthPoint,
  type MachineMemory,
  MEMORY_WARNING_DEFAULT_GB,
  type MemoryAlert,
  type MemoryPressure,
  type SystemHealthConfig,
  type SystemHealthSnapshot,
  type TaskMemory,
} from '@shared/systemHealth';
import { DatabaseService } from '@main/db';
import { supervisorService } from '@main/services/session';
import { TelemetryService, countBucket, memoryBucket } from '@main/services/telemetry';
import {
  FOOTPRINT_PERL,
  footprintOrRss,
  parseFootprints,
  parsePs,
  rssBytes,
  subtreeBytes,
  subtreePids,
  type ProcRow,
  type TreeRoot,
} from './processTree';
import {
  DARWIN_SYSCTL_NAMES,
  darwinMachineMemory,
  parseMeminfo,
  parseSysctl,
} from './machineMemory';
import {
  INITIAL_ALERT_STATE,
  parsePressureLevel,
  stepAlert,
  type AlertState,
} from './memoryAlertState';
import { buildMemoryRecord, type MainCounts, type MemoryMetric } from './memoryRecord';

const execFileAsync = promisify(execFile);

/** One sample costs a `ps` (~25 ms of CPU for 800 processes), on macOS a
 *  footprint read of Dash's own trees (~5 ms) and a `sysctl` (~2 ms) for
 *  the pressure and the available memory together; on Linux a read of
 *  `/proc/meminfo`. */
export const SAMPLE_MS = 45_000;
/** While no Dash window is on screen: the icon can't be seen, so only the
 *  warning (a desktop notification then) needs a reading. Focusing a window
 *  samples at once when the last reading is stale. */
export const HIDDEN_SAMPLE_MS = 5 * 60_000;
/** The first sample after the setting turns on or changes. */
const FIRST_SAMPLE_MS = 5_000;
const EXEC_TIMEOUT_MS = 5_000;
const TOP_TASKS = 3;

/** The dev memory log's cadence (D205), whatever the settings and the window. */
const MEMORY_LOG_MS = 60_000;
/** How long a sample waits for the renderer's report before it goes without. */
const RENDERER_REPORT_TIMEOUT_MS = 5_000;

/** The key of Dash's main process in the tree walk (task keys are task ids). */
const DASH_ROOT = Symbol('dash');

interface Sample {
  at: number;
  metric: MemoryMetric;
  totalBytes: number;
  pressure: MemoryPressure | null;
  machine: MachineMemory | null;
  tasks: TaskMemory[];
}

/** Every process, with its command line when the memory log asks for it. */
async function listProcesses(withCommands: boolean): Promise<ProcRow[]> {
  // No `ps` on Windows: there only Electron's own processes count.
  if (process.platform === 'win32') return [];
  const columns = withCommands ? 'pid=,ppid=,rss=,args=' : 'pid=,ppid=,rss=';
  try {
    const { stdout } = await execFileAsync('ps', ['-A', '-o', columns], {
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    return parsePs(String(stdout));
  } catch (err) {
    console.warn('[SystemHealth] ps failed:', err);
    return [];
  }
}

let footprintFailed = false;

/** Physical footprint per pid (macOS), or null when it can't be read (no
 *  Perl, say): the sample then falls back to RSS, and says so once. */
async function readFootprints(pids: Iterable<number>): Promise<Map<number, number> | null> {
  try {
    const { stdout } = await execFileAsync(
      'perl',
      ['-e', FOOTPRINT_PERL, ...[...pids].map(String)],
      {
        timeout: EXEC_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
    );
    const footprints = parseFootprints(String(stdout));
    return footprints.size > 0 ? footprints : null;
  } catch (err) {
    if (!footprintFailed) console.warn('[SystemHealth] footprint read failed, using RSS:', err);
    footprintFailed = true;
    return null;
  }
}

/** Some Dash window is on screen (not hidden, not minimised). */
function onScreen(): boolean {
  return BrowserWindow.getAllWindows().some((w) => w.isVisible() && !w.isMinimized());
}

interface SystemMemory {
  pressure: MemoryPressure | null;
  machine: MachineMemory | null;
}

/** One reading of every process Dash holds, before it is summed. */
interface Measurement extends SystemMemory {
  metric: MemoryMetric;
  rows: ProcRow[];
  metrics: Electron.ProcessMetric[];
  bytesByPid: Map<number, number>;
  /** Live task sessions, by their supervisor pid. */
  sessions: { taskId: string; name: string; pid: number; startedAt?: number }[];
}

/** The OS's memory pressure (macOS only: `kern.memorystatus_vm_pressure_level`,
 *  the level Activity Monitor graphs; `memory_pressure -Q` prints only a free
 *  percentage) and the available memory, in one ~2 ms `sysctl`. Elsewhere the
 *  threshold alone warns. */
async function readSystemMemory(): Promise<SystemMemory> {
  if (process.platform === 'darwin') {
    let stdout = '';
    try {
      ({ stdout } = await execFileAsync('sysctl', [...DARWIN_SYSCTL_NAMES], {
        timeout: EXEC_TIMEOUT_MS,
      }));
    } catch (err) {
      // An unknown name exits 1 but still prints the others.
      stdout = (err as { stdout?: string }).stdout ?? '';
    }
    const values = parseSysctl(String(stdout));
    const level = values.get('kern.memorystatus_vm_pressure_level');
    return {
      pressure: level === undefined ? null : parsePressureLevel(String(level)),
      machine: darwinMachineMemory(values),
    };
  }
  if (process.platform === 'linux') {
    try {
      return { pressure: null, machine: parseMeminfo(await readFile('/proc/meminfo', 'utf8')) };
    } catch {
      return { pressure: null, machine: null };
    }
  }
  return { pressure: null, machine: { totalBytes: os.totalmem(), availableBytes: os.freemem() } };
}

/**
 * Watches how much memory Dash holds: its Electron processes, everything under
 * main (terminals, services) and each task session's tree under the supervisor,
 * from one `ps`. Physical footprint on macOS, RSS on Linux, Electron's working
 * set on Windows (no `ps`).
 *
 * It samples only while one of its two renderer settings is on: the warning
 * (one `systemHealth:alert`, memoryAlertState decides when, plus a desktop
 * notification in the background) and the sidebar's health icon (a snapshot
 * per sample). Both read the same `healthLevel`.
 */
class SystemHealthServiceImpl {
  private config: SystemHealthConfig = {
    alerts: false,
    indicator: false,
    thresholdGb: MEMORY_WARNING_DEFAULT_GB,
  };
  private live = false;
  private state: AlertState = INITIAL_ALERT_STATE;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sampling = false;
  private last: Sample | null = null;
  /** The popover's timeline: every sample, two hours back, at most one per
   *  LIVE_SAMPLE_MS's worth (1,440 points, ~60 KB). */
  private readonly history = new HealthHistory(HEALTH_HISTORY_POINTS, HEALTH_HISTORY_MS);
  private loggedSource = false;
  private watchingFocus = false;
  private logTimer: ReturnType<typeof setInterval> | null = null;

  private get active(): boolean {
    return this.config.alerts || this.config.indicator;
  }

  private get thresholdBytes(): number {
    return this.config.thresholdGb * BYTES_PER_GB;
  }

  configure(next: SystemHealthConfig): void {
    const prev = this.config;
    this.config = next;
    // A reloaded renderer, or a new threshold: the icon reads the last sample now.
    if (next.indicator && this.last) this.sendSnapshot(this.last);
    const changed =
      next.alerts !== prev.alerts ||
      next.indicator !== prev.indicator ||
      next.thresholdGb !== prev.thresholdGb;
    if (!changed) return;
    // A new threshold, or the warning back on, is a fresh question: warn on its first crossing.
    if (next.thresholdGb !== prev.thresholdGb || next.alerts !== prev.alerts) {
      this.state = INITIAL_ALERT_STATE;
    }
    this.clearTimer();
    if (this.active && !this.sampling) this.schedule(FIRST_SAMPLE_MS);
    this.watchFocus();
  }

  /** A window back on screen takes focus: a reading left stale by the hidden
   *  cadence (older than SAMPLE_MS) is replaced at once. */
  private watchFocus(): void {
    if (this.watchingFocus) return;
    this.watchingFocus = true;
    app.on('browser-window-focus', () => {
      if (!this.active || this.sampling || !this.timer) return;
      if (this.last && Date.now() - this.last.at < SAMPLE_MS) return;
      this.clearTimer();
      this.schedule(0);
    });
  }

  /** The popover is open: sample now, then every LIVE_SAMPLE_MS until it closes. */
  setLive(live: boolean): void {
    if (live === this.live) return;
    this.live = live;
    if (!live || !this.config.indicator || this.sampling) return;
    this.clearTimer();
    this.schedule(0);
  }

  /** The timeline so far, oldest first, sent once as the popover opens; each
   *  snapshot after carries the next point. */
  historyPoints(): HealthPoint[] {
    return this.history.points(Date.now());
  }

  stop(): void {
    this.config = { ...this.config, alerts: false, indicator: false };
    this.clearTimer();
    if (this.logTimer) clearInterval(this.logTimer);
    this.logTimer = null;
  }

  /** Dev runs only (D205): a sample to `devMemoryLog` every minute, with
   *  each process's command and main's own `counts`. */
  startMemoryLog(counts: () => MainCounts): void {
    if (this.logTimer) return;
    this.logTimer = setInterval(() => void this.logSample(counts), MEMORY_LOG_MS);
    this.logTimer.unref?.();
  }

  private async logSample(counts: () => MainCounts): Promise<void> {
    try {
      // Main's own figures and the renderer's request first, so the whole
      // sample is of one moment.
      const now = Date.now();
      const memoryUsage = process.memoryUsage();
      const mainCounts = counts();
      const [m, renderer] = await Promise.all([
        this.measure(true),
        devMemoryLog.requestRenderer(
          () => broadcast('devMemory:requestReport'),
          RENDERER_REPORT_TIMEOUT_MS,
        ),
      ]);
      devMemoryLog.sample(
        buildMemoryRecord({
          now,
          uptimeS: Math.round(process.uptime()),
          version: app.getVersion(),
          metric: m.metric,
          mainPid: process.pid,
          rows: m.rows,
          electron: m.metrics,
          sessions: m.sessions,
          bytesByPid: m.bytesByPid,
          machine: m.machine,
          pressure: m.pressure,
          memoryUsage,
          counts: mainCounts,
          renderer,
        }),
      );
    } catch (err) {
      console.warn('[SystemHealth] memory log sample failed:', err);
    }
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => void this.tick(), ms);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    this.timer = null;
    this.sampling = true;
    try {
      const sample = await this.sample();
      this.last = sample;
      this.history.push({ at: sample.at, totalBytes: sample.totalBytes });
      if (this.config.indicator) this.sendSnapshot(sample);
      if (this.config.alerts) this.checkAlert(sample);
    } catch (err) {
      console.warn('[SystemHealth] sample failed:', err);
    } finally {
      this.sampling = false;
      if (this.active && !this.timer) this.schedule(this.nextDelay());
    }
  }

  private nextDelay(): number {
    if (!onScreen()) return HIDDEN_SAMPLE_MS;
    return this.live && this.config.indicator ? LIVE_SAMPLE_MS : SAMPLE_MS;
  }

  private checkAlert(sample: Sample): void {
    const thresholdBytes = this.thresholdBytes;
    const step = stepAlert(this.state, {
      totalBytes: sample.totalBytes,
      thresholdBytes,
      pressure: sample.pressure,
      now: sample.at,
    });
    this.state = step.state;
    if (step.alert) {
      this.alert(sample.metric, {
        reason: step.alert,
        totalBytes: sample.totalBytes,
        thresholdBytes,
        pressure: sample.pressure,
        topTasks: sample.tasks.slice(0, TOP_TASKS),
      });
    }
  }

  private sendSnapshot(sample: Sample): void {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win || win.isDestroyed()) return;
    const reading = {
      totalBytes: sample.totalBytes,
      thresholdBytes: this.thresholdBytes,
      pressure: sample.pressure,
    };
    const snapshot: SystemHealthSnapshot = {
      ...reading,
      level: healthLevel(reading),
      tasks: sample.tasks,
      machine: sample.machine,
      sampledAt: sample.at,
    };
    sendTo(win, 'systemHealth:snapshot', snapshot);
  }

  /** Every process Dash holds and its memory, read once. */
  private async measure(withCommands: boolean): Promise<Measurement> {
    const metrics = app.getAppMetrics();
    const [rows, { pressure, machine }] = await Promise.all([
      listProcesses(withCommands),
      readSystemMemory(),
    ]);

    const byJob = new Map<string, { pid: number; startedAt: number }>();
    for (const s of supervisorService.getSessions()) {
      if (s.id && s.pid !== undefined) byJob.set(s.id, { pid: s.pid, startedAt: s.startedAt });
    }
    const sessions: Measurement['sessions'] = [];
    for (const task of DatabaseService.getTasksWithSessions()) {
      const job = task.jobId ? byJob.get(task.jobId) : undefined;
      if (job === undefined || task.shelved) continue;
      sessions.push({ taskId: task.id, name: task.name, pid: job.pid, startedAt: job.startedAt });
    }
    const roots = [process.pid, ...sessions.map((s) => s.pid), ...metrics.map((m) => m.pid)];
    const { metric, bytesByPid } = await this.readMemory(rows, roots, metrics);
    return { metric, rows, metrics, bytesByPid, pressure, machine, sessions };
  }

  private async sample(): Promise<Sample> {
    const startedAt = performance.now();
    const { metric, rows, metrics, bytesByPid, pressure, machine, sessions } =
      await this.measure(false);
    const roots: TreeRoot<string | typeof DASH_ROOT>[] = sessions.map((s) => ({
      key: s.taskId,
      pid: s.pid,
    }));
    // Last, so a session that runs under main still counts as its task. Then
    // Electron's own processes, for any outside main's tree (all of them on
    // Windows, where there is no tree).
    roots.push({ key: DASH_ROOT, pid: process.pid });
    for (const m of metrics) roots.push({ key: DASH_ROOT, pid: m.pid });
    const names = new Map(sessions.map((s) => [s.taskId, s.name]));

    const bytes = subtreeBytes(rows, roots, bytesByPid);
    let totalBytes = 0;
    const tasks: TaskMemory[] = [];
    for (const [key, b] of bytes) {
      totalBytes += b;
      if (key !== DASH_ROOT) tasks.push({ taskId: key, name: names.get(key) ?? '', bytes: b });
    }
    tasks.sort((a, b) => b.bytes - a.bytes);

    if (!this.loggedSource) {
      this.loggedSource = true;
      console.log(
        `[SystemHealth] sampling every ${SAMPLE_MS / 1000}s: ${metric}, ` +
          `${rows.length ? 'ps tree' : 'no ps'}, pressure ${
            process.platform === 'darwin' ? 'sysctl kern.memorystatus_vm_pressure_level' : 'none'
          }; now ${(totalBytes / BYTES_PER_GB).toFixed(2)} GB over ${tasks.length} sessions, pressure ${pressure ?? 'n/a'}, ${
            machine
              ? `${(machine.availableBytes / BYTES_PER_GB).toFixed(1)} of ${(machine.totalBytes / BYTES_PER_GB).toFixed(1)} GB available`
              : 'available memory n/a'
          }, in ${Math.round(performance.now() - startedAt)} ms`,
      );
    }
    return { at: Date.now(), metric, totalBytes, pressure, machine, tasks };
  }

  /** Each process's memory (see the class doc), RSS when the footprint read fails. */
  private async readMemory(
    rows: readonly ProcRow[],
    rootPids: readonly number[],
    metrics: Electron.ProcessMetric[],
  ): Promise<{ metric: MemoryMetric; bytesByPid: Map<number, number> }> {
    if (rows.length === 0) {
      // workingSetSize is in KiB.
      const bytesByPid = new Map(metrics.map((m) => [m.pid, m.memory.workingSetSize * 1024]));
      return { metric: 'working_set', bytesByPid };
    }
    if (process.platform === 'darwin') {
      const pids = subtreePids(rows, rootPids);
      const footprints = await readFootprints(pids);
      if (footprints) return { metric: 'footprint', bytesByPid: footprintOrRss(rows, footprints) };
    }
    return { metric: 'rss', bytesByPid: rssBytes(rows) };
  }

  private alert(metric: MemoryMetric, alert: MemoryAlert): void {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win || win.isDestroyed()) return;
    const background = !win.isFocused();
    console.log(
      `[SystemHealth] alert (${alert.reason}): ${(alert.totalBytes / BYTES_PER_GB).toFixed(2)} GB, ` +
        `pressure ${alert.pressure ?? 'n/a'}, ${background ? 'background: notification' : 'focused: toast'}`,
    );
    sendTo(win, 'systemHealth:alert', alert);
    if (background) this.notify(win, alert);
    TelemetryService.capture('memory_warning_shown', {
      reason: alert.reason,
      memory_bucket: memoryBucket(alert.totalBytes),
      memory_metric: metric,
      live_session_count: countBucket(supervisorService.getSessions().filter((s) => s.pid).length),
    });
  }

  /** The desktop notification while Dash is in the background; the toast, with
   *  its action, waits in the window until Dash has focus. */
  private notify(win: BrowserWindow, alert: MemoryAlert): void {
    if (!Notification.isSupported()) return;
    try {
      const gb = (alert.totalBytes / BYTES_PER_GB).toFixed(1);
      const n = new Notification({
        title:
          alert.reason === 'pressure' ? 'Memory is running low' : 'Dash is using a lot of memory',
        body: `Dash and its sessions use ${gb} GB. Open Dash to put idle tasks to sleep.`,
      });
      n.on('click', () => {
        if (win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      });
      n.show();
    } catch (err) {
      console.warn('[SystemHealth] notification failed:', err);
    }
  }
}

export const systemHealthService = new SystemHealthServiceImpl();
