import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { app, powerMonitor } from 'electron';
import { isAppOnScreen } from '@main/utils/appWindow';
import { IpcError } from '@main/utils/errors';
import { broadcast } from '@main/utils/broadcast';
import { samePath } from '@main/utils/samePath';
import { DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import type { SupervisorSession } from '@shared/supervisor';
import { caught, caughtAs, ExpectedError } from '@shared/caught';
import {
  accountsService,
  claudeHomes,
  DEFAULT_HOME,
  findClaudePath,
  homeOf,
  JobsWatcher,
  JOB_STATE_FILE,
  resumedSession,
  type ClaudeHome,
  type ClaudeJob,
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
import { followSession, noteTaskSession } from './taskSessions';
import { DISPATCH_TIMEOUT_MS, LIST_TIMEOUT_MS, RESOLVE_SESSION_BUDGET_MS } from './cliTimeouts';

/** A job by what it was dispatched with, not by a listing. */
export interface GivenJob {
  id: string;
  sessionId: string;
}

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
  home: ClaudeHome;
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

/** What each home's supervisor asks of the service that holds them. */
interface SupervisorHost {
  /** Whether Dash polls, and still has the home. */
  isFollowed(supervisor: HomeSupervisor): boolean;
  isFocused(): boolean;
  rowsChanged(): void;
  /** A listing of `home` ended, whatever came of it. */
  listingEnded(home: ClaudeHome): void;
}

/**
 * One home's supervisor: Claude Code runs one per config folder, each with its
 * own jobs. Its listing and watch, what Dash changed there, and every CLI call.
 */
class HomeSupervisor {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watcher: JobsWatcher | null = null;
  private watchPending: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<SupervisorSession[]> | null = null;
  private lastRows: SupervisorSession[] = [];
  private listed = false;
  /** Its first listing has ended, whatever came of it. */
  private asked = false;
  /**
   * Per job, when Dash last changed it (dispatch, stop, respawn, rm), on a
   * counter: a listing that began earlier can't speak for it.
   */
  private changedAt = new Map<string, number>();
  private changes = 0;
  /** Jobs whose session id a dispatch is looking up: their row can still be missing. */
  private lookingUp = new Set<string>();

  constructor(
    private readonly home: ClaudeHome,
    private readonly host: SupervisorHost,
  ) {}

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
      env: { ...(opts.env ?? process.env), ...this.home.env() },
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

  private async list(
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
    return parseAgentsJson(stdout)?.map((row) => this.ownRow(row)) ?? null;
  }

  /**
   * A row of this home. A sleeping job's names the session it is in, or none
   * where that can't be told: the listing's is the one it was started with.
   */
  private ownRow(row: Omit<SupervisorSession, 'home'>): SupervisorSession {
    const own = { ...row, home: this.home.id };
    if (!row.id || row.pid !== undefined) return own;
    return { ...own, sessionId: resumedSession(this.home, row.id) ?? undefined };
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

  /**
   * The newest job that starts on `settingsFile` and was dispatched with `prompt`, from
   * the state files, which are there as soon as a job is; null for none.
   */
  async jobGiven(settingsFile: string, prompt: string): Promise<GivenJob | null> {
    const ids = await fs.promises
      .readdir(this.home.jobsDir())
      .catch(caughtAs('supervisor.jobs', []));
    const found = await Promise.all(
      ids.map(async (id) => {
        const file = path.join(this.home.jobsDir(), id, JOB_STATE_FILE);
        // The folder holds more than jobs, and one can go meanwhile.
        const raw = await fs.promises
          .readFile(file, 'utf8')
          .then(JSON.parse)
          .catch(caughtAs('supervisor.jobGiven', null));
        const launch = jobLaunchFrom(raw);
        if (!launch?.settingsFile || !samePath(launch.settingsFile, settingsFile)) return [];
        const { text, sessionId, at } = launch.prompt ?? {};
        return text === prompt && sessionId ? [{ id, sessionId, at: at ?? 0 }] : [];
      }),
    );
    return found.flat().sort((a, b) => b.at - a.at)[0] ?? null;
  }

  /** A job's `state.json`; undefined when it is gone or unreadable. */
  private async jobState(jobId: string): Promise<unknown> {
    let raw: unknown;
    try {
      const file = path.join(this.home.jobsDir(), jobId, JOB_STATE_FILE);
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

  hasListed(): boolean {
    return this.listed;
  }

  wasAsked(): boolean {
    return this.asked;
  }

  mayRun(jobId: string): boolean {
    return !this.listed || isJobRunning(this.lastRows.find((r) => r.id === jobId));
  }

  /**
   * Whether to go on listing on a timer: Dash's own home always, another while
   * a task's session can be in it or it lists one no task owns; and until it
   * has answered once, as only a listing tells that. The watch goes on in any
   * case, so a session started in one left alone is heard of.
   */
  isWanted(): boolean {
    if (this.home.id === DEFAULT_ACCOUNT_ID || !this.listed) return true;
    const tasks = this.tasksHere();
    if (!tasks) return true;
    const owned = new Set(tasks.map((task) => task.jobId));
    return tasks.some((task) => !task.shelved) || this.lastRows.some((r) => !owned.has(r.id!));
  }

  /** The tasks with a job in this home; null when they can't be read. */
  private tasksHere(): ReturnType<typeof databaseService.getTasksWithSessions> | null {
    try {
      return databaseService
        .getTasksWithSessions()
        .filter((task) => homeOf(task).id === this.home.id);
    } catch (err) {
      caught('supervisor.homeTasks', err, 'the tasks were not read');
      return null;
    }
  }

  start(): void {
    this.armWatcher();
    void this.refresh('start');
  }

  /**
   * Look at a home left alone again: a task may have been restored there, or
   * its jobs folder made since, which nothing could watch until now.
   */
  lookAgain(): void {
    if (this.timer || this.inflight) return;
    if (this.armWatcher() || this.isWanted()) void this.refresh('look-again');
  }

  /** Stop listing and watching; its last rows stay. */
  end(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.watchPending) clearTimeout(this.watchPending);
    this.watchPending = null;
    this.watcher?.stop();
    this.watcher = null;
  }

  /**
   * The jobs dir is a trigger only: a change never reads its files. Whether the
   * watch began just now: a missing dir is tried again on every refresh.
   */
  private armWatcher(): boolean {
    // Only while followed: a refresh after stopPolling() (say, during quit) must
    // not re-arm it, nor a unit test watch the real ~/.claude/jobs.
    if (!this.host.isFollowed(this)) return false;
    this.watcher ??= new JobsWatcher(this.home.jobsDir(), this.onJobsChange);
    return !this.watcher.watching && this.watcher.start();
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
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.host.isFollowed(this) || !this.isWanted()) return;
    this.timer = setTimeout(() => void this.refresh('timer'), this.pollInterval());
  }

  private pollInterval(): number {
    if (this.host.isFocused()) return POLL_FOCUSED_MS;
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
        if (changed) this.host.rowsChanged();
        await this.syncRemoteControl(reconciled.running, reconciled.unsettled, since);
        return rows;
      } catch (err) {
        caught('supervisor.refresh', err, `refresh (${reason}) failed`);
        return this.lastRows;
      } finally {
        this.inflight = null;
        this.asked = true;
        // No listing from now on began before these.
        for (const [jobId, at] of this.changedAt) if (at <= since) this.changedAt.delete(jobId);
        this.armWatcher();
        this.schedule();
        if (stale) void this.refresh('stale-listing');
        this.host.listingEnded(this.home);
      }
    })();
    return this.inflight;
  }

  /**
   * Map every task's job onto ActivityMonitor (design doc §6.6), from a
   * listing begun at change `since`. Returns the tasks whose job is running,
   * and those it skipped: their job is another home's, or Dash changed it after
   * that (`stale`: list again), or is still looking up its first row, and lists
   * again after.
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
    const pollMs = this.host.isFocused() ? POLL_FOCUSED_MS : POLL_BLURRED_MS;
    for (const task of tasks) {
      if (homeOf(task).id !== this.home.id) {
        unsettled.add(task.id);
        continue;
      }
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
        followSession(task, row.sessionId);
        // A session whose hooks Dash missed (it ran while Dash was closed).
        noteTaskSession(task.id, row.sessionId);
      }
      activityMonitor.applySupervisor(task.id, activityFromSupervisor(row), pollMs);
      if (row && isJobRunning(row)) running.set(task.id, row);
    }
    return { running, unsettled, stale };
  }
}

/**
 * Dash's boundary to Claude Code's session supervisors, one per home: dispatch,
 * listing and the lifecycle verbs, all via execFile; a supervisor owns its
 * processes and Dash never signals them. A job is a home's, so every call on one
 * names both. Emits `sessions`, every home's rows, when a listing changes some.
 */
class SupervisorServiceImpl extends EventEmitter implements SupervisorHost {
  private readonly byHome = new Map<string, HomeSupervisor>();
  private focused = true;
  private running = false;

  private of(home: ClaudeHome): HomeSupervisor {
    let supervisor = this.byHome.get(home.id);
    if (!supervisor) {
      supervisor = new HomeSupervisor(home, this);
      this.byHome.set(home.id, supervisor);
    }
    return supervisor;
  }

  /** The supervisor of every home Dash has now; one of a home it no longer has is ended and forgotten. */
  private all(): HomeSupervisor[] {
    const homes = claudeHomes();
    const kept = new Set(homes.map((home) => home.id));
    for (const [id, supervisor] of this.byHome) {
      if (kept.has(id)) continue;
      this.byHome.delete(id);
      supervisor.end();
      // Its rows are in no list from here on, and no listing of another home says so.
      if (supervisor.getSessions().length > 0) this.rowsChanged();
    }
    return homes.map((home) => this.of(home));
  }

  dispatch(
    opts: DispatchOptions,
    call?: DispatchCall,
  ): Promise<{ jobId: string; sessionId: string | null }> {
    return this.of(opts.home).dispatch(opts, call);
  }

  stop(job: ClaudeJob, call?: CliCall): Promise<void> {
    return this.of(job.home).stop(job.id, call);
  }

  respawn(job: ClaudeJob, call?: CliCall): Promise<void> {
    return this.of(job.home).respawn(job.id, call);
  }

  remove(job: ClaudeJob, call?: CliCall): Promise<void> {
    return this.of(job.home).remove(job.id, call);
  }

  logs(job: ClaudeJob): Promise<string> {
    return this.of(job.home).logs(job.id);
  }

  find(job: ClaudeJob, call?: CliCall): Promise<SupervisorSession | undefined> {
    return this.of(job.home).find(job.id, call);
  }

  /**
   * The row of `sessionId`, or of the job `jobId`, that has a process in `home`, by a
   * listing made now. Rejects when the home can't be listed: `find` can't tell that from none.
   */
  async findRunning(
    home: ClaudeHome,
    { sessionId, jobId }: { sessionId: string | null; jobId: string | null },
  ): Promise<SupervisorSession | undefined> {
    const rows = await this.listIn(home);
    return rows.find(
      (row) =>
        isJobRunning(row) &&
        ((jobId !== null && row.id === jobId) ||
          (sessionId !== null && row.sessionId === sessionId)),
    );
  }

  /** One home's jobs, running or not, listed now. Rejects when they can't be. */
  listIn(home: ClaudeHome): Promise<SupervisorSession[]> {
    return this.of(home).listAll();
  }

  jobGiven(home: ClaudeHome, settingsFile: string, prompt: string): Promise<GivenJob | null> {
    return this.of(home).jobGiven(settingsFile, prompt);
  }

  launchOf(job: ClaudeJob): Promise<JobLaunch | undefined> {
    return this.of(job.home).launchOf(job.id);
  }

  noteRemoteControl(taskId: string, job: ClaudeJob): Promise<void> {
    return this.of(job.home).noteRemoteControl(taskId, job.id);
  }

  /** Every home's jobs, running or not. Rejects when one of them can't be listed. */
  async listAll(): Promise<SupervisorSession[]> {
    const homes = claudeHomes();
    const listings = homes.map((home) =>
      this.of(home)
        .listAll()
        .catch((err: unknown) => {
          if (homes.length === 1) throw err;
          // The person reads which one: an error report never carries a message.
          throw new IpcError(
            `Claude Code did not list the sessions on ${accountsService.nameOf(home.id)}; try again`,
            'UNAVAILABLE',
            { cause: err },
          );
        }),
    );
    return (await Promise.all(listings)).flat();
  }

  /** Every home's rows, as each last listed them. */
  getSessions(): SupervisorSession[] {
    return this.all().flatMap((s) => s.getSessions());
  }

  /**
   * Whether `getSessions` is worth reading yet: Dash's own home has answered,
   * and every other has been asked. One that can't answer (its folder is
   * unreadable) counts in `unlistedHomes` rather than hold back the rest.
   */
  hasListed(): boolean {
    return this.of(DEFAULT_HOME).hasListed() && this.all().every((s) => s.wasAsked());
  }

  /** How many homes were asked for their sessions and have never answered. */
  unlistedHomes(): number {
    return this.all().filter((s) => s.wasAsked() && !s.hasListed()).length;
  }

  /** Whether the job may run, by its home's last listing; before the first one, any may. */
  mayRun(job: ClaudeJob | null): boolean {
    return job !== null && this.of(job.home).mayRun(job.id);
  }

  /** Re-read the listing of each home that is followed, and answer with every home's rows. */
  async refresh(reason: string): Promise<SupervisorSession[]> {
    await Promise.all(
      this.all()
        .filter((s) => s.isWanted())
        .map((s) => s.refresh(reason)),
    );
    return this.getSessions();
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
    for (const supervisor of this.all()) supervisor.start();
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
    for (const supervisor of this.byHome.values()) supervisor.end();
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

  isFollowed(supervisor: HomeSupervisor): boolean {
    return this.running && this.all().includes(supervisor);
  }

  isFocused(): boolean {
    return this.focused;
  }

  rowsChanged(): void {
    const rows = this.getSessions();
    this.emit('sessions', rows);
    broadcast('session:list', rows);
  }

  /** Dash's own home is always listed, so its listing is also when those left alone are looked at again. */
  listingEnded(home: ClaudeHome): void {
    if (!this.running || home.id !== DEFAULT_ACCOUNT_ID) return;
    for (const supervisor of this.all()) supervisor.lookAgain();
  }
}

export const supervisorService = new SupervisorServiceImpl();
