import { execFile } from 'child_process';
import { readFile } from 'fs/promises';
import os from 'os';
import { promisify } from 'util';
import { app } from 'electron';
import { isAppFocused, isAppOnScreen, mainWindow, notifyDesktop } from '@main/utils/appWindow';
import { broadcast } from '@main/utils/broadcast';
import { devMemoryLog } from '@main/utils/devMemoryLog';
import { IpcError } from '@main/utils/errors';
import { caught, caughtAs, isExpected } from '@shared/caught';
import {
  BYTES_PER_GB,
  HEALTH_HISTORY_MS,
  HEALTH_HISTORY_POINTS,
  LIVE_SAMPLE_MS,
  HealthHistory,
  healthLevel,
  type HealthPoint,
  type LeftApart,
  type LeftBehind,
  type MachineMemory,
  type MemoryAlert,
  type MemoryMetric,
  type MemoryPressure,
  memoryWarningDefaultGb,
  leftText,
  TOAST_COMMAND_CHARS,
  whyLeft,
  type SystemHealthConfig,
  type SystemHealthSnapshot,
  type StopProcessOutcome,
  type SystemReport,
  type TaskHealth,
  type TaskLabel,
  type TaskMemory,
} from '@shared/systemHealth';
import { sessionsByJob, type SupervisorSession } from '@shared/supervisor';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportDrift } from '@main/claudeContract/driftReporter';
import { databaseService } from '@main/db';
import { jobOf, keyOf } from '@main/services/claude';
import { isJobRunning, supervisorService } from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { ageBucket, countBucket, memoryBucket } from '@shared/telemetryBuckets';
import {
  FOOTPRINT_PERL,
  SYSTEM_PERL,
  footprintOrRss,
  inSameSession,
  isSameStart,
  orphanedSince,
  parseFootprints,
  rssBytes,
  shownCommand,
  stillRunning,
  subtreePids,
  topmost,
  type ProcRow,
} from './processTree';
import { endProcesses, type Ending } from './endProcesses';
import { readListeningPorts, type PortsByPid } from './listeningPorts';
import { listProcesses, listProcessesToSignal } from './processListing';
import { NO_TAGS, readProcessTags, tagsStillOf } from './processTags';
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
import { buildMemoryRecord, type MainCounts } from './memoryRecord';
import { buildSystemReport, sumMemory, withLeftRunning, type TaskDetached } from './systemReport';
import {
  isClaudesOwn,
  processOwnership,
  type ListedSession,
  type ProcessOwnership,
  type ProcessTags,
  type TaskOwned,
} from './taskOwnership';

const execFileAsync = promisify(execFile);

/** One sample costs a `ps` (~25 ms of CPU for 800 processes), on macOS a
 *  footprint read of Dash's own trees (~5 ms), a `ps` of every environment
 *  and one without them in a child (~200 ms) and a `sysctl` (~2 ms) for the pressure and the
 *  available memory together; on Linux reads of `/proc`. */
export const SAMPLE_MS = 45_000;
/** While no Dash window is on screen: the icon can't be seen, so only the
 *  warning (a desktop notification then) needs a reading. Focusing a window
 *  samples at once when the last reading is stale. */
export const HIDDEN_SAMPLE_MS = 5 * 60_000;
/** The first sample after the setting turns on or changes. */
const FIRST_SAMPLE_MS = 5_000;
const EXEC_TIMEOUT_MS = 5_000;
const TOP_TASKS = 3;

/** The dev memory log's cadence, whatever the settings and the window: a run's log needs even samples. */
const MEMORY_LOG_MS = 60_000;
/** How long a sample waits for the renderer's report before it goes without. */
const RENDERER_REPORT_TIMEOUT_MS = 5_000;

/** One failed footprint read turns a sample into RSS, which counts shared pages: only once
 *  this many in a row are is it what the machine gives. */
const LASTING_RSS_SAMPLES = 3;

/** `read()`'s answer serves the calls that come this soon after it. */
const REPORT_FRESH_MS = 2_000;

interface Sample {
  at: number;
  metric: MemoryMetric;
  totalBytes: number;
  pressure: MemoryPressure | null;
  machine: MachineMemory | null;
  tasks: TaskHealth[];
  unlistedHomes: number;
  /** The heaviest sessions, for the warning. */
  topTasks: TaskMemory[];
}

/** The processes to sample; none where they can't be read. */
async function sampleProcesses(): Promise<ProcRow[]> {
  // No `ps` on Windows: there only Electron's own processes count.
  if (process.platform === 'win32') return [];
  try {
    return await listProcesses();
  } catch (err) {
    caught('systemHealth.ps', err, 'ps failed');
    return [];
  }
}

/** Whether a failure of a read every sample makes is still to be told: an expected one and a
 *  fault once a run each, so a timeout doesn't keep a fault after it quiet. */
function untold(): (err: unknown) => boolean {
  const told = { expected: false, fault: false };
  return (err) => {
    const kind = isExpected(err) ? 'expected' : 'fault';
    const isFirst = !told[kind];
    told[kind] = true;
    return isFirst;
  };
}

const footprintsUntold = untold();
const tagsUntold = untold();

/** Physical footprint per pid (macOS), or null when it can't be read (no
 *  Perl, say): the sample then falls back to RSS. */
async function readFootprints(pids: Iterable<number>): Promise<Map<number, number> | null> {
  try {
    const { stdout } = await execFileAsync(
      SYSTEM_PERL,
      ['-e', FOOTPRINT_PERL, ...[...pids].map(String)],
      {
        timeout: EXEC_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
    );
    const footprints = parseFootprints(String(stdout));
    return footprints.size > 0 ? footprints : null;
  } catch (err) {
    if (footprintsUntold(err)) caught('systemHealth.footprints', err, 'using RSS');
    return null;
  }
}

interface SystemMemory {
  pressure: MemoryPressure | null;
  machine: MachineMemory | null;
}

/** One reading of every process Dash holds. */
interface Measurement extends SystemMemory {
  at: number;
  metric: MemoryMetric;
  rows: ProcRow[];
  metrics: Electron.ProcessMetric[];
  bytesByPid: Map<number, number>;
  /** Live task sessions, by their supervisor pid. */
  sessions: { taskId: string; name: string; pid: number; startedAt?: number }[];
  /** Whether Claude Code has told Dash its sessions yet: false makes `sessions` unknown, not empty. */
  sessionsListed: boolean;
  /** Config folders that never told theirs, so their tasks are missing. */
  unlistedHomes: number;
  /** Whether the metric holds well enough to call a process left running by it. */
  flagsProcesses: boolean;
  /** What each session, and Dash, holds of `rows`. */
  ownership: ProcessOwnership;
  /** What runs on its own, by the task that started it. */
  detached: TaskDetached[];
  /** What the tasks' processes listen on, where this reading asked. */
  portsByPid: PortsByPid;
  /** Dash and every session together. */
  totalBytes: number;
  /** What each task holds, heaviest first. */
  tasks: TaskMemory[];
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

/** What Claude Code lists, as `processOwnership` takes it. */
function listedSessions(rows: readonly SupervisorSession[]): ListedSession[] {
  return rows.flatMap((row) =>
    row.pid === undefined
      ? []
      : { pid: row.pid, background: row.kind === 'background', running: isJobRunning(row) },
  );
}

/** Tells that a task's session doesn't read as Claude Code, without what it does read as. */
function reportNotClaude(taskId: string): void {
  reportDrift({
    kind: 'unparseable-output',
    path: 'session',
    source: 'process-tree',
    // Its own: it can be older than the one installed.
    claudeVersion: claudeVersionFor(taskId),
  });
}

/** A task by its id alone, as a tag names it. */
function labelOf(taskId: string): TaskLabel {
  const task = databaseService.getTask(taskId);
  if (!task) return { taskId, name: null, archived: false };
  const isShelved = task.archivedAt ?? databaseService.getProject(task.projectId)?.archivedAt;
  return { taskId, name: task.name, archived: Boolean(isShelved) };
}

/** Once a day: how much runs on its own that a person is shown. */
function countDetached(tasks: readonly TaskHealth[]): void {
  const found = tasks
    .map((t) => t.leftRunning.filter((p) => p.detached))
    .filter((of) => of.length > 0);
  if (found.length === 0) return;
  const processes = found.flat();
  telemetryService.capture('left_processes_found', {
    count: countBucket(processes.length),
    tasks: countBucket(found.length),
    oldest: ageBucket(Math.max(...processes.map((p) => p.ageSec))),
  });
}

function readCpu(): SystemReport['cpu'] {
  const [one = 0, five = 0, fifteen = 0] = os.loadavg();
  return { cores: os.availableParallelism(), load: [one, five, fifteen] };
}

/** What a task's session has started and Dash may end, as read while it ran (`sessionProcesses`). */
export interface StartedProcesses {
  /** Null for a task whose session didn't run: there is only `detached` then. */
  sessionPid: number | null;
  processes: readonly ProcRow[];
  /** What it started that Dash doesn't end, in whole branches (`leftApart`). */
  apart: readonly ProcRow[];
  /** What the task left running on its own: told, and ended by the person alone. */
  detached: readonly ProcRow[];
  /** Every process of the first reading, by which a later one is new. */
  rows: readonly ProcRow[];
}

/** `before` with what `now`, read after it, adds. A process in both keeps its first reading, which
 *  tells whether it has come to lead a kernel session since. */
function mergeStarted(before: StartedProcesses | null, now: StartedProcesses): StartedProcesses {
  if (!before) return now;
  const merge = (first: readonly ProcRow[], then: readonly ProcRow[]): ProcRow[] => {
    const again = new Set(stillRunning(first, then));
    return [...first, ...then.filter((r) => !again.has(r))];
  };
  const known = new Set([...before.processes, ...before.apart].map((r) => r.pid));
  return {
    sessionPid: now.sessionPid,
    processes: merge(before.processes, now.processes),
    apart: merge(before.apart, now.apart),
    // One that was under the session at first is among those above.
    detached: merge(before.detached, now.detached).filter((r) => !known.has(r.pid)),
    rows: before.rows,
  };
}

/** What of `started` runs, by a listing made `now`, with what it left to pid 1 since; all of it
 *  without one. By name alone, as Claude Code's own listing may be what is missing. */
function stillStarted(
  { processes, apart, rows }: StartedProcesses,
  now: readonly ProcRow[] | null,
): { failed: ProcRow[]; apart: ProcRow[] } {
  if (!now) return { failed: [...processes], apart: topmost(apart) };
  const notClaudes = (some: readonly ProcRow[]) => some.filter((r) => !isClaudesOwn(r.command));
  const running = stillRunning(processes, now);
  const inSession = inSameSession(processes, running);
  return {
    failed: notClaudes([...inSession, ...orphanedSince(rows, processes, now)]),
    apart: topmost(
      notClaudes([...running.filter((r) => !inSession.includes(r)), ...stillRunning(apart, now)]),
    ),
  };
}

/** Whose each process is, in any listing made while Claude Code lists `listed`. */
const ownershipWith =
  (listed: readonly ListedSession[]) =>
  (rows: readonly ProcRow[]): ProcessOwnership =>
    processOwnership(rows, { listed, dashPid: process.pid });

const shown = (rows: readonly ProcRow[]): LeftApart[] =>
  rows.map(({ pid, command }) => ({ pid, command: shownCommand(command) }));

function leftBehind(left: {
  failed: readonly ProcRow[];
  open?: readonly ProcRow[];
  apart: readonly ProcRow[];
  alone?: readonly ProcRow[];
  checked: boolean;
}): LeftBehind {
  const unended = shown(left.failed);
  const open = shown(left.open ?? []);
  const apart = shown(left.apart);
  const alone = shown(left.alone ?? []);
  return {
    processes: [...unended, ...open, ...apart, ...alone],
    reason: whyLeft({ unended, open, apart, alone, checked: left.checked }),
  };
}

export interface StopRequest {
  taskId: string;
  pid: number;
  startedAt: number;
  detached: boolean;
}

/** What a task's Stop is counted by. */
function stateOf(taskId: string): 'running' | 'asleep' | 'archived' | 'deleted' {
  const { name, archived } = labelOf(taskId);
  if (name === null) return 'deleted';
  if (archived) return 'archived';
  return supervisorService.mayRun(jobOf(databaseService.getTask(taskId))) ? 'running' : 'asleep';
}

/** Ends what the person pressed Stop on, or throws with what is in the way. */
async function endOne(ending: Omit<Ending, 'earlier'>): Promise<StopProcessOutcome> {
  if (ending.targets.size === 0) {
    throw new IpcError(
      'This is, or runs, a Claude Code session, so it was left running',
      'CONFLICT',
    );
  }
  const left = await endProcesses(ending);
  const behind = leftBehind({ ...left, checked: true });
  if (left.failed.length > 0) {
    throw new IpcError(leftText(behind, { commandChars: TOAST_COMMAND_CHARS }), 'UNAVAILABLE');
  }
  if (left.open.length > 0) return { kind: 'still-running', left: behind };
  return { kind: 'stopped', apart: shown(left.apart) };
}

/** Who `watch` tells of each sample. */
export interface HealthWatcher {
  onReport(report: SystemReport): void;
  /** The sample gave no report: a reading failed, or the sessions aren't known yet. */
  onFailure(err: unknown): void;
}

/**
 * Watches how much memory Dash holds: its Electron processes, everything under
 * main (terminals, services) and what each task's session holds under the supervisor,
 * from one `ps`. Physical footprint on macOS, RSS on Linux, Electron's working
 * set on Windows (no `ps`).
 *
 * It samples for two readers. The renderer, while one of its two settings is on:
 * the warning (one `systemHealth:alert`, memoryAlertState decides when, plus a
 * desktop notification in the background) and the sidebar's health icon (a
 * snapshot per sample), both on the same `healthLevel`. And `watch`'s listeners,
 * while there are any. Each has its own timer, as the renderer's cadence follows
 * the window and a watch's doesn't; one sample serves whichever is due.
 */
class SystemHealthServiceImpl {
  private config: SystemHealthConfig = {
    alerts: false,
    indicator: false,
    thresholdGb: memoryWarningDefaultGb(process.platform === 'darwin'),
  };
  private live = false;
  private state: AlertState = INITIAL_ALERT_STATE;
  /** The renderer's next sample. */
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The renderer's sample came due: the one in flight, or the next, is for it. */
  private rendererDue = false;
  private sampling = false;
  /** The sample in flight was taken before a process was ended: another is due after it. */
  private outdated = false;
  /** How many macOS samples in a row fell back to RSS. */
  private rssSamples = 0;
  private readonly watchers = new Set<HealthWatcher>();
  private watchTimer: ReturnType<typeof setTimeout> | null = null;
  private lastReport: SystemReport | null = null;
  private reading: Promise<SystemReport> | null = null;
  private last: Sample | null = null;
  /** The popover's timeline: every sample, two hours back, at most one per
   *  LIVE_SAMPLE_MS's worth (1,440 points, ~60 KB). */
  private readonly history = new HealthHistory(HEALTH_HISTORY_POINTS, HEALTH_HISTORY_MS);
  /** What `processTags` last answered, with the listing it was asked for. */
  private tagged: { at: number; tags: ProcessTags; rows: readonly ProcRow[] } | null = null;
  /** The popover has opened and its rows' ports are still to be read; once, not every 5 seconds. */
  private portsDue = false;
  /** What was read then, while the popover stays open. */
  private listening: { ports: PortsByPid; rows: readonly ProcRow[] } | null = null;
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
    // A new threshold: the icon reads the last sample by it now.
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
    if (this.active && !this.rendererDue) this.schedule(FIRST_SAMPLE_MS);
    this.watchFocus();
  }

  /** A window back on screen takes focus: a reading left stale by the hidden
   *  cadence (older than SAMPLE_MS) is replaced at once. */
  private watchFocus(): void {
    if (this.watchingFocus) return;
    this.watchingFocus = true;
    app.on('browser-window-focus', () => {
      if (!this.active || this.rendererDue || !this.timer) return;
      if (this.last && Date.now() - this.last.at < SAMPLE_MS) return;
      this.sampleNow();
    });
  }

  /** The popover is open: sample now, then every LIVE_SAMPLE_MS until it closes. */
  setLive(live: boolean): void {
    if (live === this.live) return;
    this.live = live;
    this.portsDue = live;
    if (!live) this.listening = null;
    if (live && this.config.indicator) this.sampleNow();
  }

  /** The renderer's next sample at once, unless one is on its way. */
  private sampleNow(): void {
    if (!this.active || this.rendererDue) return;
    this.clearTimer();
    this.schedule(0);
  }

  /** A sample that shows what has just changed: one in flight may not. */
  private sampleAgain(): void {
    if (this.sampling) this.outdated = true;
    else this.sampleNow();
  }

  /** The timeline so far, oldest first, sent once as the popover opens; each
   *  snapshot after carries the next point. */
  historyPoints(): HealthPoint[] {
    return this.history.points(Date.now());
  }

  stop(): void {
    this.config = { ...this.config, alerts: false, indicator: false };
    this.clearTimer();
    this.watchers.clear();
    this.scheduleWatch(0);
    if (this.logTimer) clearInterval(this.logTimer);
    this.logTimer = null;
  }

  /** A fresh report; calls in flight, and those just after one, share it. */
  read(): Promise<SystemReport> {
    const age = this.lastReport ? Date.now() - this.lastReport.sampledAt : Infinity;
    // A negative age is a clock set back, not a report from the future.
    if (this.lastReport && age >= 0 && age < REPORT_FRESH_MS) {
      return Promise.resolve(this.lastReport);
    }
    this.reading ??= this.measure({ tagsFrom: 'now', askPorts: true })
      .then((m) => this.report(m))
      .finally(() => {
        this.reading = null;
      });
    return this.reading;
  }

  /**
   * Tells `watcher` of every sample, one now and then at least one per SAMPLE_MS,
   * whatever the renderer's settings and the window; never before this returns.
   * Returns the unsubscribe.
   */
  watch(watcher: HealthWatcher): () => void {
    this.watchers.add(watcher);
    this.scheduleWatch(0);
    return () => {
      this.watchers.delete(watcher);
      if (this.watchers.size === 0) this.scheduleWatch(0);
    };
  }

  /**
   * Ends one thing a task started, with what is under it (`endable`), and names what it left
   * running apart (`leftApart`). `detached` is as the person was shown it, since they were asked
   * by that: one under the session by then isn't ended as one on its own, nor the other way.
   * Throws when it can't tell, or when something still runs after.
   */
  async stopProcess({ detached, ...asked }: StopRequest): Promise<StopProcessOutcome> {
    const report = (outcome: 'stopped' | 'already_ended' | 'failed') =>
      telemetryService.capture('left_process_stopped', {
        found: detached ? 'by_tag' : 'under_session',
        task_state: stateOf(asked.taskId),
        outcome,
      });
    try {
      const outcome = await (detached ? this.stopDetached(asked) : this.stopUnderSession(asked));
      report(
        outcome.kind === 'stopped'
          ? 'stopped'
          : outcome.kind === 'already-ended'
            ? 'already_ended'
            : 'failed',
      );
      return outcome;
    } catch (err) {
      report('failed');
      throw err;
    }
  }

  /** Signals nothing unless `pid` and `startedAt` are what the task's tag places on its own, both
   *  read again now: the person may have looked at the question for a while. */
  private async stopDetached({
    taskId,
    pid,
    startedAt,
  }: Omit<StopRequest, 'detached'>): Promise<StopProcessOutcome> {
    const isIn = (rows: readonly ProcRow[]) =>
      rows.some((r) => r.pid === pid && isSameStart(r.startedAt, startedAt));
    const ownershipOf = ownershipWith(listedSessions(await this.listSessions()));
    try {
      const seen = await listProcessesToSignal();
      if (!isIn(seen)) return { kind: 'already-ended' };
      const tags = await this.tagsToSignal(ownershipOf(seen).unplaced());
      // After the tags: a pid can go to another program while they are read.
      const rows = await listProcessesToSignal();
      if (!isIn(rows)) return { kind: 'already-ended' };
      const ownership = ownershipOf(rows);
      const own = ownership.detached(tagsStillOf(tags, seen, rows)).get(taskId);
      if (!own?.tops.includes(pid)) {
        throw new IpcError(
          'Dash can no longer tell that this task started it, so it was left running',
          'CONFLICT',
        );
      }
      if (ownership.holdsSession(pid)) {
        throw new IpcError(
          'A Claude Code session runs under this and would end with it, so it was left running',
          'CONFLICT',
        );
      }
      const targets = ownership.endable([pid], null);
      return await endOne({ rows, targets, sessionPid: null, ownershipOf });
    } finally {
      this.sampleAgain();
    }
  }

  private async tagsToSignal(pids: ReadonlySet<number>): Promise<ProcessTags> {
    try {
      return await readProcessTags(pids, app.getPath('userData'));
    } catch (err) {
      caught('systemHealth.tagsToSignal', err, 'nothing was stopped');
      throw new IpcError('Dash could not read which task started it; try again', 'UNAVAILABLE', {
        cause: err,
      });
    }
  }

  /** Signals nothing unless `pid` and `startedAt` are a direct child of the task's session, asked
   *  for now, and Dash doesn't run under it. */
  private async stopUnderSession({
    taskId,
    pid,
    startedAt,
  }: Omit<StopRequest, 'detached'>): Promise<StopProcessOutcome> {
    const session = await this.readSession(taskId);
    if (!session) return { kind: 'no-session' };
    const { rows, ownershipOf, owned } = session;
    try {
      if (!rows.some((r) => r.pid === pid && isSameStart(r.startedAt, startedAt))) {
        return { kind: 'already-ended' };
      }
      if (!owned.tops.includes(pid)) {
        throw new IpcError(
          "This process is no longer the task session's, so it was left running",
          'CONFLICT',
        );
      }
      if (pid === owned.dashTop) {
        throw new IpcError(
          'Dash itself runs under this process, so it was left running',
          'CONFLICT',
        );
      }
      const targets = ownershipOf(rows).endable([pid], session.pid);
      return await endOne({ rows, targets, sessionPid: session.pid, ownershipOf });
    } finally {
      this.sampleAgain();
    }
  }

  /** What the task's session has running under it that Dash may end, for `endSurvivors` once it is
   *  stopped, with what `before`, an earlier answer, holds; `before` when it doesn't run. With what
   *  the task left running on its own, to tell of. Throws when it can't tell. */
  async sessionProcesses(
    taskId: string,
    before: StartedProcesses | null = null,
  ): Promise<StartedProcesses | null> {
    // No `ps` on Windows.
    if (process.platform === 'win32') return null;
    const session = await this.readSession(taskId, async () => {
      try {
        return await this.listSessions();
      } catch (err) {
        // Of a task that was asleep there is nothing to tell.
        if (supervisorService.mayRun(jobOf(databaseService.getTask(taskId)))) throw err;
        return [];
      }
    });
    if (!session) return before ?? this.leftAlone(taskId);
    const { pid, rows, ownershipOf, owned } = session;
    const ownership = ownershipOf(rows);
    const pids = ownership.endable(owned.tops, pid);
    const apart = ownership.leftApart(pids);
    return mergeStarted(before, {
      sessionPid: pid,
      processes: rows.filter((r) => pids.has(r.pid)),
      apart: rows.filter((r) => apart.has(r.pid)),
      detached: await this.detachedOf(taskId, rows, ownership),
      rows,
    });
  }

  /** The same for a task whose session doesn't run; null for nothing, or where it can't be read,
   *  as nothing there is to end. */
  private async leftAlone(taskId: string): Promise<StartedProcesses | null> {
    const rows = await sampleProcesses();
    const ownership = ownershipWith(listedSessions(supervisorService.getSessions()))(rows);
    const detached = await this.detachedOf(taskId, rows, ownership);
    return detached.length > 0
      ? { sessionPid: null, processes: [], apart: [], detached, rows }
      : null;
  }

  private async detachedOf(
    taskId: string,
    rows: readonly ProcRow[],
    ownership: ProcessOwnership,
  ): Promise<ProcRow[]> {
    const tags = await this.processTags(rows, ownership.unplaced(), true);
    const tops = new Set(ownership.detached(tags).get(taskId)?.tops);
    return rows.filter((r) => tops.has(r.pid));
  }

  /** Ends those of `sessionProcesses`' answer that still run, with what they started since.
   *  Returns what may still run, what Dash doesn't end included; null for nothing. The task is gone
   *  by then, so whoever asked has to tell of them. */
  async endSurvivors(started: StartedProcesses): Promise<LeftBehind | null> {
    const noted = [...started.processes, ...started.apart];
    if (noted.length + started.detached.length === 0) return null;
    let first: ProcRow[] | null = null;
    let left: { failed: ProcRow[]; apart: ProcRow[] };
    let checked = true;
    try {
      first = await listProcessesToSignal();
      left = await this.endLeft(started, noted, first);
    } catch (err) {
      caught('systemHealth.endSurvivors', err, 'what a session left was not checked');
      checked = false;
      left = await this.runningOf(started, first);
    }
    const alone = first ? stillRunning(started.detached, first) : started.detached;
    if (left.failed.length + left.apart.length + alone.length === 0) return null;
    return leftBehind({ ...left, alone, checked });
  }

  /** What of `sessionProcesses`' answer runs now, for a session that would not stop. */
  async stillRunningOf(started: StartedProcesses): Promise<LeftApart[]> {
    const { failed, apart } = await this.runningOf(started);
    return shown([...failed, ...apart]);
  }

  /** `stillStarted` by a new listing, or by `last` when there is none to be had. */
  private async runningOf(
    started: StartedProcesses,
    last: readonly ProcRow[] | null = null,
  ): Promise<{ failed: ProcRow[]; apart: ProcRow[] }> {
    return stillStarted(
      started,
      await listProcessesToSignal().catch(caughtAs('systemHealth.runningOf', last)),
    );
  }

  /** What runs after that: what would not end, and what Dash doesn't end. */
  private async endLeft(
    { sessionPid, processes, rows: seen }: StartedProcesses,
    noted: readonly ProcRow[],
    first: readonly ProcRow[],
  ): Promise<{ failed: ProcRow[]; apart: ProcRow[] }> {
    // By pid and start time, not by parent: a process whose parent ended moves to pid 1.
    if (
      stillRunning(noted, first).length === 0 &&
      orphanedSince(seen, processes, first).length === 0
    ) {
      return { failed: [], apart: [] };
    }
    const ownershipOf = ownershipWith(listedSessions(await this.listSessions()));
    const rows = await listProcessesToSignal();
    const left = inSameSession(processes, stillRunning(processes, rows)).map((r) => r.pid);
    return endProcesses({
      rows,
      targets: ownershipOf(rows).endable(left, sessionPid),
      sessionPid,
      ownershipOf,
      earlier: { rows: seen, processes, running: stillRunning(noted, rows) },
    });
  }

  /** The task's session, archived or not, and what it holds, by listings made now: the last
   *  ones Dash took can be minutes old. Null when it doesn't run; throws when that can't be
   *  read, or its pid isn't Claude Code's. */
  private async readSession(
    taskId: string,
    list: () => Promise<SupervisorSession[]> = () => this.listSessions(),
  ): Promise<{
    pid: number;
    rows: ProcRow[];
    ownershipOf: (rows: readonly ProcRow[]) => ProcessOwnership;
    owned: TaskOwned;
  } | null> {
    const task = databaseService.getTask(taskId);
    const job = jobOf(task);
    if (!job) return null;
    const listed = await list();
    const session = sessionsByJob(listed).get(keyOf(job));
    if (session?.pid === undefined || !isJobRunning(session)) return null;
    const { pid } = session;
    const rows = await listProcessesToSignal();
    if (!rows.some((r) => r.pid === pid)) return null;
    const ownershipOf = ownershipWith(listedSessions(listed));
    const owned = ownershipOf(rows).task(pid);
    if (owned.doubt) {
      reportNotClaude(taskId);
      throw new IpcError(
        "Dash could not tell the task session's process, so it ended nothing",
        'CONFLICT',
      );
    }
    return { pid, rows, ownershipOf, owned };
  }

  private async listSessions(): Promise<SupervisorSession[]> {
    try {
      return await supervisorService.listAll();
    } catch (err) {
      caught('systemHealth.sessions', err, 'the sessions were not listed');
      // One of several accounts': it says whose.
      if (err instanceof IpcError) throw err;
      throw new IpcError("Dash could not read Claude Code's sessions; try again", 'UNAVAILABLE', {
        cause: err,
      });
    }
  }

  /** Dev runs only, as the log is a tool for finding causes: a sample to `devMemoryLog` every minute, with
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
        // The record says nothing of what runs on its own.
        this.measure({ tagsFrom: 'nowhere' }),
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
          ownership: m.ownership,
          bytesByPid: m.bytesByPid,
          machine: m.machine,
          pressure: m.pressure,
          memoryUsage,
          counts: mainCounts,
          renderer,
        }),
      );
    } catch (err) {
      caught('systemHealth.memoryLog', err, 'no memory log sample');
    }
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      this.rendererDue = true;
      void this.tick();
    }, ms);
    this.timer.unref?.();
  }

  /** The watchers' next sample in `ms`; none without watchers. */
  private scheduleWatch(ms: number): void {
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = null;
    if (this.watchers.size === 0) return;
    this.watchTimer = setTimeout(() => void this.tick(), ms);
    this.watchTimer.unref?.();
  }

  private async tick(): Promise<void> {
    // The sample in flight serves whoever came due meanwhile.
    if (this.sampling) return;
    this.sampling = true;
    try {
      const m = await this.sample();
      if (this.rendererDue) this.feedRenderer(m);
      if (this.watchers.size > 0) {
        const report = this.report(m);
        for (const watcher of [...this.watchers]) watcher.onReport(report);
      }
    } catch (err) {
      caught('systemHealth.sample', err, 'no sample');
      for (const watcher of [...this.watchers]) watcher.onFailure(err);
    } finally {
      this.sampling = false;
      const { outdated } = this;
      this.outdated = false;
      if (this.rendererDue) {
        this.rendererDue = false;
        if (this.active && !this.timer) this.schedule(this.nextDelay());
      }
      if (outdated) this.sampleNow();
      this.scheduleWatch(SAMPLE_MS);
    }
  }

  private feedRenderer(m: Measurement): void {
    const { at, metric, totalBytes, pressure, machine, unlistedHomes } = m;
    const tasks = withLeftRunning(m.tasks, m);
    const topTasks = m.tasks.slice(0, TOP_TASKS);
    const sample: Sample = {
      at,
      metric,
      totalBytes,
      pressure,
      machine,
      tasks,
      unlistedHomes,
      topTasks,
    };
    this.last = sample;
    this.history.push({ at, totalBytes });
    if (this.config.indicator) this.sendSnapshot(sample);
    if (this.config.alerts) this.checkAlert(sample);
    countDetached(tasks);
  }

  private report(m: Measurement): SystemReport {
    // Either gap would read as every session having ended.
    if (!m.sessionsListed) {
      throw new IpcError("Dash hasn't read its sessions yet; try again", 'UNAVAILABLE');
    }
    if (m.rows.length === 0 && process.platform !== 'win32') {
      throw new IpcError('Dash could not list the processes; try again', 'UNAVAILABLE');
    }
    this.lastReport = buildSystemReport({
      ...m,
      thresholdBytes: this.thresholdBytes,
      cpu: readCpu(),
    });
    return this.lastReport;
  }

  private nextDelay(): number {
    if (!isAppOnScreen()) return HIDDEN_SAMPLE_MS;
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
        topTasks: sample.topTasks,
      });
    }
  }

  private sendSnapshot(sample: Sample): void {
    broadcast('systemHealth:snapshot', this.snapshotOf(sample));
  }

  /** The last sample while the health icon is on, for a window that has just opened. */
  lastSnapshot(): SystemHealthSnapshot | null {
    return this.config.indicator && this.last ? this.snapshotOf(this.last) : null;
  }

  private snapshotOf(sample: Sample): SystemHealthSnapshot {
    const reading = {
      totalBytes: sample.totalBytes,
      thresholdBytes: this.thresholdBytes,
      pressure: sample.pressure,
    };
    return {
      ...reading,
      level: healthLevel(reading),
      tasks: sample.tasks,
      unlistedHomes: sample.unlistedHomes,
      machine: sample.machine,
      sampledAt: sample.at,
    };
  }

  /** Every task's session that has a process, by the supervisor's listing. */
  private liveSessions(listed: readonly SupervisorSession[]): Measurement['sessions'] {
    const byJob = sessionsByJob(listed);
    const sessions: Measurement['sessions'] = [];
    for (const task of databaseService.getTasksWithSessions()) {
      const job = byJob.get(keyOf(jobOf(task)!));
      if (job?.pid === undefined || !isJobRunning(job) || task.shelved) continue;
      sessions.push({ taskId: task.id, name: task.name, pid: job.pid, startedAt: job.startedAt });
    }
    return sessions;
  }

  /** What each of `rows` that no session is above carries. Read at most every SAMPLE_MS unless
   *  `fresh`, so the popover's faster samples cost nothing here. */
  private async processTags(
    rows: readonly ProcRow[],
    pids: ReadonlySet<number>,
    fresh: boolean,
  ): Promise<ProcessTags> {
    const age = this.tagged ? Date.now() - this.tagged.at : Infinity;
    // A `ps` that failed lists nothing: an answer for that would stand for a good one until the next.
    if (rows.length > 0 && (fresh || age < 0 || age >= SAMPLE_MS)) {
      try {
        const tags = await readProcessTags(pids, app.getPath('userData'));
        this.tagged = { at: Date.now(), tags, rows };
      } catch (err) {
        if (tagsUntold(err)) caught('systemHealth.tags', err, 'the tags were not read');
      }
    }
    return this.tagged ? tagsStillOf(this.tagged.tags, this.tagged.rows, rows) : NO_TAGS;
  }

  private knownPorts(rows: readonly ProcRow[]): PortsByPid {
    if (!this.listening) return new Map();
    const { ports } = this.listening;
    return new Map(
      stillRunning(this.listening.rows, rows).flatMap(({ pid }) => {
        const known = ports.get(pid);
        return known ? [[pid, known] as const] : [];
      }),
    );
  }

  /** Every process Dash holds and its memory, read once and summed. */
  private async measure({
    tagsFrom = 'lately',
    askPorts = false,
  }: { tagsFrom?: 'now' | 'lately' | 'nowhere'; askPorts?: boolean } = {}): Promise<Measurement> {
    const metrics = app.getAppMetrics();
    const [rows, { pressure, machine }] = await Promise.all([
      sampleProcesses(),
      readSystemMemory(),
    ]);

    const sessionsListed = supervisorService.hasListed();
    const unlistedHomes = supervisorService.unlistedHomes();
    const listed = supervisorService.getSessions();
    const sessions = this.liveSessions(listed);
    const ownership = processOwnership(rows, {
      listed: listedSessions(listed),
      dashPid: process.pid,
    });
    for (const { taskId, pid } of sessions) {
      if (ownership.task(pid).doubt) reportNotClaude(taskId);
    }
    const tags =
      tagsFrom === 'nowhere'
        ? NO_TAGS
        : await this.processTags(rows, ownership.unplaced(), tagsFrom === 'now');
    const detached = [...ownership.detached(tags)].map(([taskId, held]) => ({
      ...labelOf(taskId),
      ...held,
    }));
    const roots = [
      process.pid,
      ...sessions.map((s) => s.pid),
      ...detached.flatMap((d) => d.tops),
      ...metrics.map((m) => m.pid),
    ];
    const started = new Set([
      ...sessions.flatMap((s) => [...ownership.task(s.pid).pids]),
      ...detached.flatMap((d) => [...d.pids]),
    ]);
    const [{ metric, bytesByPid }, portsByPid] = await Promise.all([
      this.readMemory(rows, roots, metrics),
      askPorts ? readListeningPorts(started) : this.knownPorts(rows),
    ]);
    const dashPids = [process.pid, ...metrics.map((m) => m.pid)];
    this.rssSamples = process.platform === 'darwin' && metric === 'rss' ? this.rssSamples + 1 : 0;
    return {
      at: Date.now(),
      metric,
      rows,
      metrics,
      bytesByPid,
      pressure,
      machine,
      sessions,
      sessionsListed,
      unlistedHomes,
      flagsProcesses: this.rssSamples === 0 || this.rssSamples >= LASTING_RSS_SAMPLES,
      ownership,
      detached,
      portsByPid,
      ...sumMemory({ bytesByPid, sessions, ownership, dashPids }),
    };
  }

  private async sample(): Promise<Measurement> {
    const startedAt = performance.now();
    const askPorts = this.portsDue;
    this.portsDue = false;
    const m = await this.measure({ askPorts });
    if (askPorts && this.live) this.listening = { ports: m.portsByPid, rows: m.rows };
    if (!this.loggedSource) {
      this.loggedSource = true;
      const { metric, rows, totalBytes, tasks, pressure, machine } = m;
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
    return m;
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
    // No window, no one to warn: a Dock-only Dash on macOS.
    if (!mainWindow()) return;
    const background = !isAppFocused();
    console.log(
      `[SystemHealth] alert (${alert.reason}): ${(alert.totalBytes / BYTES_PER_GB).toFixed(2)} GB, ` +
        `pressure ${alert.pressure ?? 'n/a'}, ${background ? 'background: notification' : 'focused: toast'}`,
    );
    broadcast('systemHealth:alert', alert);
    if (background) notifyMemoryAlert(alert);
    telemetryService.capture('memory_warning_shown', {
      reason: alert.reason,
      memory_bucket: memoryBucket(alert.totalBytes),
      memory_metric: metric,
      live_session_count: countBucket(supervisorService.getSessions().filter((s) => s.pid).length),
    });
  }
}

/** The desktop notification while Dash is in the background; the toast, with
 *  its action, waits in the window until Dash has focus. */
function notifyMemoryAlert(alert: MemoryAlert): void {
  const gb = (alert.totalBytes / BYTES_PER_GB).toFixed(1);
  notifyDesktop({
    title: alert.reason === 'pressure' ? 'Memory is running low' : 'Dash is using a lot of memory',
    body: `Dash and its sessions use ${gb} GB. Open Dash to put idle tasks to sleep.`,
  });
}

export const systemHealthService = new SystemHealthServiceImpl();
