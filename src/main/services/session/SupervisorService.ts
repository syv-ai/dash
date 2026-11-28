import * as path from 'path';
import { EventEmitter } from 'events';
import { app, BrowserWindow, powerMonitor, type WebContents } from 'electron';
import { sendTo } from '@main/utils/broadcast';
import type { SupervisorSession } from '@shared/types';
import { findClaudePath, claudeConfigDir, JobsWatcher } from '@main/services/claude';
import { activityMonitor } from './ActivityMonitor';
import { DatabaseService } from '@main/db';
import {
  activityFromSupervisor,
  buildDispatchArgs,
  type DispatchArgsOptions,
  parseAgentsJson,
  sameSessions,
} from './supervisorSession';
import {
  checkAgentsJson,
  checkDispatchOutput,
  exitCodeDrift,
} from '@main/claudeContract/cliSchemas';
import { isDispatchFailure, parseDispatchOutput } from '@main/claudeContract/supervisorOutput';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { execCli } from './cliExec';
import { DISPATCH_TIMEOUT_MS, LIST_TIMEOUT_MS, RESOLVE_SESSION_BUDGET_MS } from './cliTimeouts';

/** Poll cadence for `claude agents --json --all` (design doc §6.6). */
export const POLL_FOCUSED_MS = 15_000;
export const POLL_BLURRED_MS = 60_000;
/**
 * With no window on screen. The jobs watcher still hears every background
 * session's change, so the poll is only a safety net; showing the window
 * focuses it, which lists at once.
 */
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

/** A dispatch: where and with what env, plus everything its argv is built from. */
export interface DispatchOptions extends DispatchArgsOptions {
  cwd: string;
  env: Record<string, string>;
}

export class DispatchError extends Error {
  constructor(
    message: string,
    readonly output: string,
  ) {
    super(message);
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
 * Dash's boundary to Claude Code's session supervisor: dispatch (`claude
 * --bg`), read (`claude agents --json`), and the lifecycle verbs. Every call
 * shells out with execFile; the supervisor owns the processes and Dash never
 * signals them. `startPolling()` runs the reconcile loop that keeps ActivityMonitor
 * and the renderer's session list in step with the supervisor.
 *
 * Events: `sessions` (SupervisorSession[]) when a listing's rows differ from
 * the last one's (and after the first).
 */
class SupervisorServiceImpl extends EventEmitter {
  private sender: WebContents | null = null;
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
   * counter: a listing that began earlier can't speak for it (race M6).
   */
  private changedAt = new Map<string, number>();
  private changes = 0;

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
      throw new Error(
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
    call: CliCall = {},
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
        );
      }
      // Non-zero exit but the job was created — treat as dispatched.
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
   * The row for a fresh job can trail the `backgrounded` line by a moment, so
   * the lookup retries briefly, within RESOLVE_SESSION_BUDGET_MS: the job is
   * made, and a still-missing session id is backfilled by the reconcile loop
   * (see reconcile()), so it never costs the start its deadline.
   */
  private async resolveSession(
    jobId: string,
    cwd: string,
    call: CliCall,
  ): Promise<{ jobId: string; sessionId: string | null }> {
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
        if (!signal.aborted) console.warn('[Supervisor] listing after dispatch failed:', err);
        break;
      }
    }
    return null;
  }

  async list(
    opts: { cwd?: string; all?: boolean } = {},
    call: CliCall = {},
  ): Promise<SupervisorSession[]> {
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
      if (!/not found|no such|unknown/i.test(text)) throw err;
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

  /** Find a background session by job id in the full listing. */
  async find(jobId: string, call: CliCall = {}): Promise<SupervisorSession | undefined> {
    const rows = await this.list({ all: true }, call);
    return rows.find((r) => r.id === jobId);
  }

  // ── Reconcile loop ────────────────────────────────────────

  setSender(sender: WebContents | null): void {
    this.sender = sender;
    if (sender) sendTo(sender, 'session:list', this.lastRows);
  }

  getSessions(): SupervisorSession[] {
    return this.lastRows;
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

  /** The jobs dir is a trigger only; its files are never read. */
  private armWatcher(): void {
    // Only while polling: stopPolling() closes the watcher, and a refresh fired
    // by a lifecycle verb afterwards (say, during quit) must not re-arm it. It
    // also keeps unit tests, which never start polling, from putting a live
    // fs.watch on the developer's real ~/.claude/jobs.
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
    const onScreen = BrowserWindow.getAllWindows().some((w) => w.isVisible() && !w.isMinimized());
    return onScreen ? POLL_BLURRED_MS : POLL_HIDDEN_MS;
  }

  /**
   * Re-read the full listing and reconcile. Concurrent callers share one
   * in-flight listing; the timer is re-armed after every run. Listeners and
   * the renderer hear of it only when the rows changed; ActivityMonitor hears
   * every listing, since whether it trusts one depends on how fresh its hooks are.
   * A job Dash changed while the listing ran is left to one more listing,
   * which follows at once.
   */
  refresh(reason: string): Promise<SupervisorSession[]> {
    if (this.inflight) return this.inflight;
    const since = this.changes;
    let stale = false;
    this.inflight = (async () => {
      try {
        const rows = await this.list({ all: true });
        const changed = !this.listed || !sameSessions(this.lastRows, rows);
        this.listed = true;
        this.lastRows = rows;
        stale = this.reconcile(rows, since);
        if (changed) {
          this.emit('sessions', rows);
          if (this.sender) sendTo(this.sender, 'session:list', rows);
        }
        return rows;
      } catch (err) {
        console.warn(`[Supervisor] refresh (${reason}) failed:`, err);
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
   * listing begun at change `since`. Returns whether it skipped a job Dash
   * changed after that.
   */
  private reconcile(rows: SupervisorSession[], since: number): boolean {
    let tasks;
    try {
      tasks = DatabaseService.getTasksWithSessions();
    } catch (err) {
      console.warn('[Supervisor] task lookup failed:', err);
      return false;
    }
    let stale = false;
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
        continue;
      }
      const row = byId.get(task.jobId!);
      if (row?.sessionId && !task.sessionId) {
        DatabaseService.setTaskSession(task.id, { jobId: task.jobId, sessionId: row.sessionId });
      }
      activityMonitor.applySupervisor(task.id, activityFromSupervisor(row), pollMs);
    }
    return stale;
  }
}

export const supervisorService = new SupervisorServiceImpl();
