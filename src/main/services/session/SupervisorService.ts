import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { app, powerMonitor } from 'electron';
import { isAppOnScreen } from '@main/utils/appWindow';
import { IpcError } from '@main/utils/errors';
import { broadcast } from '@main/utils/broadcast';
import type { SupervisorSession } from '@shared/supervisor';
import { caught, ExpectedError } from '@shared/caught';
import {
  findClaudePath,
  claudeConfigDir,
  JobsWatcher,
  JOB_STATE_FILE,
} from '@main/services/claude';
import { activityMonitor } from './ActivityMonitor';
import { databaseService } from '@main/db';
import {
  activityFromSupervisor,
  buildDispatchArgs,
  type DispatchArgsOptions,
  parseAgentsJson,
  jobLaunchFrom,
  type JobLaunch,
  isJobRunning,
  jobCreatedAt,
  remoteControlUrlFrom,
  sameSessions,
} from './supervisorSession';
import { remoteControlService, type JobLink } from './RemoteControlService';
import {
  checkAgentsJson,
  checkDispatchOutput,
  exitCodeDrift,
} from '@main/claudeContract/cliSchemas';
import { isDispatchFailure, parseDispatchOutput } from '@main/claudeContract/supervisorOutput';
import { checkJobState } from '@main/claudeContract/internalSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { execCli } from '@main/utils/cliExec';
import { noteTaskSession, setTaskSession } from './taskSessions';
import { DISPATCH_TIMEOUT_MS, LIST_TIMEOUT_MS, RESOLVE_SESSION_BUDGET_MS } from './cliTimeouts';

/** Poll cadence for `claude agents --json --all` (design doc §6.6). */
export const POLL_FOCUSED_MS = 15_000;
export const POLL_BLURRED_MS = 60_000;
/** With no window on screen: the jobs watcher hears every change, so this is a safety net. */
export const POLL_HIDDEN_MS = 5 * 60_000;
/** How long a jobs-folder change waits, so a burst of them costs one listing. */
const WATCH_COALESCE_MS = 1_000;

/**
 * Every CLI call takes one: a session start's deadline (sessionOps) aborts
 * the call it is in, killing the child.
 */
export interface CliCall {
  signal?: AbortSignal;
}

/** A dispatch's own: `created` hears of the job as soon as it has an id, while its session id is looked up. */
export interface DispatchCall extends CliCall {
  created?: (jobId: string) => void;
}

/** A dispatch: where and with what env, plus everything its argv is built from. */
export interface DispatchOptions extends DispatchArgsOptions {
  cwd: string;
  env: Record<string, string>;
}

/** `claude --bg` started no session. `UNAVAILABLE` over IPC, answered rather
 *  than reported unless its cause is a fault (a spawn that was refused): its
 *  message carries Claude Code's output, which the pane shows. */
export class DispatchError extends IpcError {
  constructor(
    message: string,
    readonly output: string,
    options?: { cause?: unknown },
  ) {
    super(message, 'UNAVAILABLE', options);
    this.name = 'DispatchError';
  }
}

/** A dispatch that printed no job id: drift unless Dash knows its words (checkDispatchOutput). */
function reportDispatchOutput(output: string): void {
  reportFindings('dispatch', checkDispatchOutput(output), claudeVersionFor());
}

/** `<claude config dir>/jobs`: watched as a change trigger only (JobsWatcher). */
function jobsDir(): string {
  return path.join(claudeConfigDir(), 'jobs');
}

/**
 * Dash's boundary to Claude Code's session supervisor: dispatch, listing and
 * the lifecycle verbs, all via execFile; the supervisor owns the processes and
 * Dash never signals them. Emits `sessions` when a listing's rows change.
 */
class SupervisorServiceImpl extends EventEmitter {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watcher: JobsWatcher | null = null;
  private watchPending: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<SupervisorSession[]> | null = null;
  private focused = true;
  private running = false;
  private lastRows: SupervisorSession[] = [];
  private listed = false;
  /**
   * Per job, when Dash last changed it (dispatch, stop, respawn, rm), on a
   * counter: a listing that began earlier can't speak for it.
   */
  private changedAt = new Map<string, number>();
  private changes = 0;
  /** Jobs whose session id a dispatch is looking up: their row can still be missing. */
  private lookingUp = new Set<string>();

  /** Dash just changed `jobId`: a listing in flight is stale for it. */
  private changed(jobId: string): void {
    this.changedAt.set(jobId, ++this.changes);
  }

  // ── CLI calls ─────────────────────────────────────────────

  private async run(
    args: string[],
    opts: { cwd?: string; env?: Record<string, string>; timeout: number } & CliCall,
  ): Promise<{ stdout: string; stderr: string }> {
    const claudePath = await findClaudePath();
    if (!claudePath) {
      throw new ExpectedError(
        'Claude CLI not found. Install with: npm install -g @anthropic-ai/claude-code',
      );
    }
    const isWin = process.platform === 'win32';
    const file = isWin ? 'cmd.exe' : claudePath;
    const fullArgs = isWin ? ['/c', claudePath, ...args] : args;
    return execCli(file, fullArgs, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      timeout: opts.timeout,
      signal: opts.signal,
    });
  }

  /**
   * Start a session under the supervisor in `cwd`. Resolves with the short job
   * id and, when the listing already shows the row, the session UUID.
   */
  async dispatch(
    opts: DispatchOptions,
    call: DispatchCall = {},
  ): Promise<{ jobId: string; sessionId: string | null }> {
    const args = buildDispatchArgs(opts);
    let output: string;
    try {
      const { stdout, stderr } = await this.run(args, {
        cwd: opts.cwd,
        env: opts.env,
        timeout: DISPATCH_TIMEOUT_MS,
        signal: call.signal,
      });
      output = `${stdout}\n${stderr}`;
    } catch (err) {
      const e = err as { stdout?: unknown; stderr?: unknown; message?: string };
      output = `${String(e.stdout ?? '')}\n${String(e.stderr ?? '')}`;
      const jobId = parseDispatchOutput(output);
      if (!jobId) {
        // Killed by the start's deadline: no drift, and no job id to read.
        if (call.signal?.aborted) throw err;
        reportDispatchOutput(output);
        throw new DispatchError(
          `claude --bg failed: ${output.trim() || e.message || String(err)}`,
          output,
          { cause: err },
        );
      }
      // Non-zero exit, but the job was created.
      this.changed(jobId);
      reportFindings('dispatch', exitCodeDrift(err), claudeVersionFor());
      return this.resolveSession(jobId, opts.cwd, call);
    }
    const jobId = parseDispatchOutput(output);
    if (jobId) this.changed(jobId);
    if (!jobId || isDispatchFailure(output)) {
      if (!jobId) reportDispatchOutput(output);
      throw new DispatchError(
        `claude --bg did not start a session: ${output.trim() || '(no output)'}`,
        output,
      );
    }
    return this.resolveSession(jobId, opts.cwd, call);
  }

  /**
   * A fresh job's row can trail its `backgrounded` line, so retry briefly
   * (RESOLVE_SESSION_BUDGET_MS); reconcile backfills a still-missing session id.
   */
  private async resolveSession(
    jobId: string,
    cwd: string,
    call: DispatchCall,
  ): Promise<{ jobId: string; sessionId: string | null }> {
    // Past the caller's deadline nobody wants the job: it is about to be undone.
    if (!call.signal?.aborted) call.created?.(jobId);
    this.lookingUp.add(jobId);
    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort(), RESOLVE_SESSION_BUDGET_MS);
    const signal = call.signal ? AbortSignal.any([call.signal, budget.signal]) : budget.signal;
    const gaveUp = new Promise<null>((resolve) =>
      signal.addEventListener('abort', () => resolve(null), { once: true }),
    );
    try {
      const sessionId = await Promise.race([this.lookUpSession(jobId, cwd, signal), gaveUp]);
      return { jobId, sessionId };
    } finally {
      clearTimeout(timer);
      this.lookingUp.delete(jobId);
      // A listing begun meanwhile may have missed the row.
      this.changed(jobId);
      void this.refresh('dispatch');
    }
  }

  private async lookUpSession(
    jobId: string,
    cwd: string,
    signal: AbortSignal,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < 4 && !signal.aborted; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
      try {
        const rows = await this.list({ cwd, all: true }, { signal });
        const sessionId = rows.find((r) => r.id === jobId)?.sessionId;
        if (sessionId) return sessionId;
      } catch (err) {
        if (!signal.aborted) caught('supervisor.lookUp', err, 'listing after a dispatch failed');
        break;
      }
    }
    return null;
  }

  async list(
    opts: { cwd?: string; all?: boolean } = {},
    call: CliCall = {},
  ): Promise<SupervisorSession[]> {
    return (await this.readListing(opts, call)) ?? [];
  }

  /** Every job, running or not. Rejects also when the output is no listing, so an empty answer
   *  means there are none. */
  async listAll(): Promise<SupervisorSession[]> {
    const rows = await this.readListing({ all: true });
    if (!rows) throw new ExpectedError('claude agents printed no listing');
    return rows;
  }

  /** The listing's rows; null when its output is no listing. */
  private async readListing(
    opts: { cwd?: string; all?: boolean },
    call: CliCall = {},
  ): Promise<SupervisorSession[] | null> {
    const args = ['agents', '--json'];
    if (opts.all) args.push('--all');
    if (opts.cwd) args.push('--cwd', opts.cwd);
    let stdout: string;
    try {
      ({ stdout } = await this.run(args, { timeout: LIST_TIMEOUT_MS, ...call }));
    } catch (err) {
      if (!call.signal?.aborted) {
        reportFindings('agents-json', exitCodeDrift(err), claudeVersionFor());
      }
      throw err;
    }
    reportFindings('agents-json', checkAgentsJson(stdout), claudeVersionFor());
    return parseAgentsJson(stdout);
  }

  async stop(jobId: string, call: CliCall = {}): Promise<void> {
    await this.run(['stop', jobId], { timeout: LIST_TIMEOUT_MS, ...call });
    this.changed(jobId);
    void this.refresh('stop');
  }

  async respawn(jobId: string, call: CliCall = {}): Promise<void> {
    await this.run(['respawn', jobId], { timeout: DISPATCH_TIMEOUT_MS, ...call });
    this.changed(jobId);
    void this.refresh('respawn');
  }

  /** Forget the job (transcript kept). Tolerates an already-removed id. */
  async remove(jobId: string, call: CliCall = {}): Promise<void> {
    try {
      await this.run(['rm', jobId], { timeout: LIST_TIMEOUT_MS, ...call });
    } catch (err) {
      const text = String((err as { stderr?: unknown }).stderr ?? err);
      if (!/no session matching|not found|no such|unknown/i.test(text)) throw err;
    }
    this.changed(jobId);
    void this.refresh('remove');
  }

  /**
   * The job's recent terminal output (`claude logs <jobId>`): a raw TUI repaint
   * stream, not lines. Replay it into a TerminalMirror to read it as text. A
   * timed-out read still returns what was printed.
   */
  async logs(jobId: string): Promise<string> {
    try {
      const { stdout } = await this.run(['logs', jobId], { timeout: LIST_TIMEOUT_MS });
      return stdout;
    } catch (err) {
      const e = err as { killed?: boolean; stdout?: unknown };
      if (e.killed && e.stdout) return String(e.stdout);
      throw err;
    }
  }

  async find(jobId: string, call: CliCall = {}): Promise<SupervisorSession | undefined> {
    const rows = await this.list({ all: true }, call);
    return rows.find((r) => r.id === jobId);
  }

  /**
   * What the job starts with (jobLaunchFrom): undefined when its state file
   * can't say. The listing doesn't carry it.
   */
  async launchOf(jobId: string): Promise<JobLaunch | undefined> {
    const raw = await this.jobState(jobId);
    return raw === undefined ? undefined : jobLaunchFrom(raw);
  }

  /** A job's `state.json`; undefined when it is gone or unreadable. */
  private async jobState(jobId: string): Promise<unknown> {
    let raw: unknown;
    try {
      const file = path.join(jobsDir(), jobId, JOB_STATE_FILE);
      raw = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    } catch (err) {
      // Gone, or mid-write (Claude Code renames a temp file over it).
      caught('supervisor.jobState', err);
      return undefined;
    }
    reportFindings('job-state', checkJobState(raw), claudeVersionFor());
    return raw;
  }

  /**
   * Each running job's remote-control link, from its `state.json` (the listing
   * doesn't carry it), for RemoteControlService to judge. A task whose job Dash
   * changed while these were read waits for the next listing.
   */
  private async syncRemoteControl(
    running: ReadonlyMap<string, SupervisorSession>,
    unsettled: ReadonlySet<string>,
    since: number,
  ): Promise<void> {
    const looks = await remoteControlService.look(
      await Promise.all(
        [...running].map(([taskId, row]) => this.remoteControlJob(taskId, row.id!)),
      ),
    );
    const skipped = new Set(unsettled);
    const settled = looks.filter(({ taskId, jobId }) => {
      if ((this.changedAt.get(jobId) ?? 0) <= since) return true;
      skipped.add(taskId);
      return false;
    });
    remoteControlService.update(settled, skipped);
  }

  /**
   * Take what the job's state and transcript say of remote control now, running
   * or not: the person may have turned it on or off since the last listing, or
   * while Dash was closed, and a start or a restart acts on it. Never throws:
   * remote control doesn't hold up a session.
   */
  async noteRemoteControl(taskId: string, jobId: string): Promise<void> {
    try {
      await remoteControlService.settle(await this.remoteControlJob(taskId, jobId));
    } catch (err) {
      caught('supervisor.remoteControl', err, `remote control of ${taskId} was not read`);
    }
  }

  private async remoteControlJob(taskId: string, jobId: string): Promise<JobLink> {
    const state = await this.jobState(jobId);
    return { taskId, jobId, url: remoteControlUrlFrom(state), createdAt: jobCreatedAt(state) };
  }

  // ── Reconcile loop ────────────────────────────────────────

  getSessions(): SupervisorSession[] {
    return this.lastRows;
  }

  /** Whether a listing has answered yet: until then `getSessions` is empty for want of one. */
  hasListed(): boolean {
    return this.listed;
  }

  /** Whether the job may run, by the last listing; before the first one, any may. */
  mayRun(jobId: string | null | undefined): boolean {
    if (!jobId) return false;
    return !this.listed || isJobRunning(this.lastRows.find((r) => r.id === jobId));
  }

  startPolling(): void {
    if (this.running) return;
    this.running = true;
    app.on('browser-window-focus', this.onFocus);
    app.on('browser-window-blur', this.onBlur);
    try {
      powerMonitor.on('resume', this.onResume);
    } catch {
      // powerMonitor is unavailable before app ready / under tests.
    }
    this.armWatcher();
    void this.refresh('start');
  }

  stopPolling(): void {
    if (!this.running) return;
    this.running = false;
    app.removeListener('browser-window-focus', this.onFocus);
    app.removeListener('browser-window-blur', this.onBlur);
    try {
      powerMonitor.removeListener('resume', this.onResume);
    } catch {
      // see startPolling()
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.watchPending) clearTimeout(this.watchPending);
    this.watchPending = null;
    this.watcher?.stop();
    this.watcher = null;
  }

  private onFocus = (): void => {
    this.focused = true;
    void this.refresh('focus');
  };

  private onBlur = (): void => {
    this.focused = false;
  };

  private onResume = (): void => {
    void this.refresh('power-resume');
  };

  /** The jobs dir is a trigger only: a change never reads its files. */
  private armWatcher(): void {
    // Only while polling: a refresh after stopPolling() (say, during quit) must
    // not re-arm it, nor a unit test watch the real ~/.claude/jobs.
    if (!this.running) return;
    this.watcher ??= new JobsWatcher(jobsDir(), this.onJobsChange);
    if (!this.watcher.watching) this.watcher.start(); // a missing dir is retried on every refresh
  }

  /**
   * A job's session may have changed. The first change arms one listing a
   * moment later and later ones ride on it: unlike a debounce, a steady stream
   * of changes can't hold the listing off.
   */
  private onJobsChange = (): void => {
    if (this.watchPending) return;
    this.watchPending = setTimeout(() => {
      this.watchPending = null;
      void this.refresh('jobs-watch');
    }, WATCH_COALESCE_MS);
  };

  private schedule(): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh('timer'), this.pollInterval());
  }

  private pollInterval(): number {
    if (this.focused) return POLL_FOCUSED_MS;
    // Wayland can't report minimize and some X11 window managers call a window
    // on another workspace visible, so there this stays at the blurred rate.
    return isAppOnScreen() ? POLL_BLURRED_MS : POLL_HIDDEN_MS;
  }

  /**
   * Re-read the listing and reconcile; concurrent callers share one in flight.
   * ActivityMonitor hears every listing (its trust depends on hook freshness),
   * listeners only changed rows. A job Dash changed meanwhile waits for one
   * more listing, which follows at once.
   */
  refresh(reason: string): Promise<SupervisorSession[]> {
    if (this.inflight) return this.inflight;
    const since = this.changes;
    let stale = false;
    this.inflight = (async () => {
      try {
        const rows = await this.readListing({ all: true });
        // The catch keeps the last rows: no listing doesn't mean no sessions.
        if (!rows) throw new ExpectedError('the output is not a listing');
        const changed = !this.listed || !sameSessions(this.lastRows, rows);
        this.listed = true;
        this.lastRows = rows;
        const reconciled = this.reconcile(rows, since);
        stale = reconciled.stale;
        if (changed) {
          this.emit('sessions', rows);
          broadcast('session:list', rows);
        }
        await this.syncRemoteControl(reconciled.running, reconciled.unsettled, since);
        return rows;
      } catch (err) {
        caught('supervisor.refresh', err, `refresh (${reason}) failed`);
        return this.lastRows;
      } finally {
        this.inflight = null;
        // No listing from now on began before these.
        for (const [jobId, at] of this.changedAt) if (at <= since) this.changedAt.delete(jobId);
        this.armWatcher();
        this.schedule();
        if (stale) void this.refresh('stale-listing');
      }
    })();
    return this.inflight;
  }

  /**
   * Map every task's job onto ActivityMonitor (design doc §6.6), from a
   * listing begun at change `since`. Returns the tasks whose job is running,
   * and those it skipped: Dash changed their job after that (`stale`: list
   * again), or is still looking up its first row, and lists again after.
   */
  private reconcile(
    rows: SupervisorSession[],
    since: number,
  ): { running: Map<string, SupervisorSession>; unsettled: Set<string>; stale: boolean } {
    const running = new Map<string, SupervisorSession>();
    const unsettled = new Set<string>();
    let stale = false;
    let tasks;
    try {
      tasks = databaseService.getTasksWithSessions();
    } catch (err) {
      caught('supervisor.tasks', err, 'the tasks were not read');
      return { running, unsettled, stale };
    }
    const byId = new Map(rows.filter((r) => r.id).map((r) => [r.id!, r] as const));
    // How long a hook outranks the listing: the on-screen cadences, even while hidden.
    const pollMs = this.focused ? POLL_FOCUSED_MS : POLL_BLURRED_MS;
    for (const task of tasks) {
      if (task.shelved) {
        activityMonitor.unregister(task.id);
        continue;
      }
      if ((this.changedAt.get(task.jobId!) ?? 0) > since) {
        stale = true;
        unsettled.add(task.id);
        continue;
      }
      const row = byId.get(task.jobId!);
      if (!row && this.lookingUp.has(task.jobId!)) {
        unsettled.add(task.id);
        continue;
      }
      if (row?.sessionId) {
        if (!task.sessionId) {
          setTaskSession(task.id, { jobId: task.jobId, sessionId: row.sessionId });
        }
        // A session whose hooks Dash missed (it ran while Dash was closed).
        noteTaskSession(task.id, row.sessionId);
      }
      activityMonitor.applySupervisor(task.id, activityFromSupervisor(row), pollMs);
      if (row && isJobRunning(row)) running.set(task.id, row);
    }
    return { running, unsettled, stale };
  }
}

export const supervisorService = new SupervisorServiceImpl();
