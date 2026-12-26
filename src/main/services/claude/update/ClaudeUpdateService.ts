import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { app } from 'electron';
import { broadcast } from '@main/utils/broadcast';
import { caught } from '@shared/caught';
import type { ClaudeUpdateMode, ClaudeUpdateState } from '@shared/claudeUpdate';
import { sessionsByJob, type SupervisorSession } from '@shared/supervisor';
import {
  activityEvents,
  activityMonitor,
  taskSessionService,
  supervisorService,
  tellRestartFailures,
  type RestartFailure,
} from '@main/services/session';
import { ClaudeUpdateController } from './claudeUpdateController';
import {
  parseLsofExecutable,
  parseSessionCliVersion,
  versionFromExecutablePath,
  type LiveSessionVersion,
} from './claudeUpdatePlan';
import {
  findClaudePath,
  detectClaudeCli,
  redetectClaudeCli,
  jobKeyOf,
  jobOf,
  type ClaudeJob,
} from '@main/services/claude';
import { databaseService } from '@main/db';
import { telemetryService } from '@main/services/telemetry';
import { claudeVersionFor, noteTaskClaudeVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkJobState } from '@main/claudeContract/internalSchemas';

/**
 * How often the installed binary is checked for a change. Only a stat: the
 * `claude --version` probe runs when the binary's real path or mtime moved
 * (the native installer swaps the `~/.local/bin/claude` symlink to a new
 * `versions/<v>` file; an npm update rewrites the package in place).
 */
const INSTALL_CHECK_MS = 60_000;

const execFileAsync = promisify(execFile);

/**
 * Restarts live task sessions onto a Claude Code update: the supervisor
 * restarts itself on a new binary, but running sessions keep their process.
 * A session's version comes from its process (see readSessionVersion):
 * neither `claude agents --json` nor any hook payload carries one.
 */
class ClaudeUpdateServiceImpl {
  private timer: ReturnType<typeof setInterval> | null = null;
  private binaryKey: string | null = null;
  /** By `jobKey`: what the job's process runs. */
  private versionCache = new Map<string, { pid: number; version: string }>();
  private reportedUpdate: string | null = null;
  /** The batch's restarts that failed, told as one. */
  private failures: RestartFailure[] = [];
  private readonly controller = new ClaudeUpdateController({
    getActivity: () => activityMonitor.getAll(),
    restartTask: async (taskId) => {
      await taskSessionService.restartAndStart(taskId, {
        tell: (failure) => this.failures.push(failure),
      });
    },
    batchEnded: () => tellRestartFailures(this.failures.splice(0)),
    publish: (state) => {
      broadcast('claudeUpdate:state', state);
      // Once per installed version per run: an update live sessions don't run yet.
      if (state.installedVersion && state.outdated.length > 0) {
        if (state.installedVersion !== this.reportedUpdate) {
          this.reportedUpdate = state.installedVersion;
          telemetryService.capture('claude_update_detected', {
            outdated_count: state.outdated.length,
          });
        }
      }
    },
  });

  start(): void {
    if (this.timer) return;
    supervisorService.on('sessions', this.onSessions);
    activityEvents.on('change', this.onActivity);
    app.on('browser-window-focus', this.onFocus);
    this.timer = setInterval(this.onFocus, INSTALL_CHECK_MS);
    this.onFocus();
    this.onSessions(supervisorService.getSessions());
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    supervisorService.removeListener('sessions', this.onSessions);
    activityEvents.removeListener('change', this.onActivity);
    app.removeListener('browser-window-focus', this.onFocus);
  }

  getState(): ClaudeUpdateState {
    return this.controller.getState();
  }

  restart(mode: ClaudeUpdateMode): void {
    telemetryService.capture('claude_update_restart_requested', {
      mode,
      outdated_count: this.controller.getState().outdated.length,
    });
    this.controller.restart(mode);
  }

  cancel(): void {
    this.controller.cancel();
  }

  private onActivity = (): void => {
    this.controller.onActivity();
  };

  private onFocus = (): void => {
    void this.checkInstalled();
  };

  private onSessions = (rows: SupervisorSession[]): void => {
    void this.readSessions(rows);
  };

  /** Re-probe `claude --version` when the binary behind the path changed. */
  private async checkInstalled(): Promise<void> {
    try {
      const claudePath = await findClaudePath();
      if (!claudePath) return;
      const real = await fs.promises.realpath(claudePath);
      const { mtimeMs } = await fs.promises.stat(real);
      const key = `${real}:${mtimeMs}`;
      if (key === this.binaryKey) return;
      const { version } = await (this.binaryKey === null ? detectClaudeCli() : redetectClaudeCli());
      this.binaryKey = key;
      this.controller.setInstalled(version);
    } catch (err) {
      caught('claudeUpdate.checkInstalled', err, 'the installed version was not checked');
    }
  }

  /** The live task sessions (a listed job with a process) and their versions. */
  private async readSessions(rows: SupervisorSession[]): Promise<void> {
    let tasks;
    try {
      tasks = databaseService.getTasksWithSessions();
    } catch (err) {
      caught('claudeUpdate.tasks', err, 'the tasks were not read');
      return;
    }
    const pids = new Map([...sessionsByJob(rows)].map(([key, row]) => [key, row.pid] as const));
    for (const [key, { pid }] of this.versionCache) {
      if (pids.get(key) !== pid) this.versionCache.delete(key);
    }
    const live = tasks.flatMap((task) => {
      const job = task.shelved ? null : jobOf(task);
      const key = jobKeyOf(task);
      const pid = key === null ? undefined : pids.get(key);
      return job && key !== null && pid !== undefined ? [{ taskId: task.id, job, key, pid }] : [];
    });
    const sessions: LiveSessionVersion[] = await Promise.all(
      live.map(async ({ taskId, job, key, pid }) => {
        const version = await this.readVersion(job, key, pid);
        noteTaskClaudeVersion(taskId, version);
        return { taskId, version };
      }),
    );
    this.controller.setSessions(sessions);
  }

  /**
   * The version a session's process runs, cached per job and pid: a process
   * never changes its version. Uncached while unknown, so a fresh job whose
   * `state.json` has no `cliVersion` yet is read again next time.
   */
  private async readVersion(job: ClaudeJob, key: string, pid: number): Promise<string | null> {
    const cached = this.versionCache.get(key);
    if (cached?.pid === pid) return cached.version;
    const version = await readSessionVersion(job, pid);
    if (version) this.versionCache.set(key, { pid, version });
    return version;
  }
}

/** The executable's `versions/<v>` (native installs), else the job's `state.json` `cliVersion`. */
async function readSessionVersion(job: ClaudeJob, pid: number): Promise<string | null> {
  const executable = await processExecutable(pid);
  const fromPath = executable ? versionFromExecutablePath(executable) : null;
  if (fromPath) return fromPath;
  try {
    const file = path.join(job.home.jobsDir(), job.id, 'state.json');
    const text = await fs.promises.readFile(file, 'utf8');
    reportJobStateDrift(text);
    return parseSessionCliVersion(text);
  } catch (err) {
    caught('claudeUpdate.sessionVersion', err);
    return null;
  }
}

/** Drift in a job's `state.json` (read here only for a session's version its executable
 *  doesn't name). */
function reportJobStateDrift(text: string): void {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // A file mid-write; the next listing reads it again.
    return;
  }
  reportFindings('job-state', checkJobState(raw), claudeVersionFor());
}

/** A process's executable path: `/proc` on Linux, `lsof` on macOS; null elsewhere or on failure. */
async function processExecutable(pid: number): Promise<string | null> {
  try {
    if (process.platform === 'linux') return await fs.promises.readlink(`/proc/${pid}/exe`);
    if (process.platform !== 'darwin') return null;
    const { stdout } = await execFileAsync('lsof', ['-a', '-p', String(pid), '-d', 'txt', '-Fn'], {
      timeout: 5_000,
    });
    return parseLsofExecutable(stdout);
  } catch (err) {
    caught('claudeUpdate.processExecutable', err);
    return null;
  }
}

export const claudeUpdateService = new ClaudeUpdateServiceImpl();
