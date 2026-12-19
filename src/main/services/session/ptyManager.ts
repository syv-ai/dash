import type { IPty } from 'node-pty';
import * as fs from 'fs';
import {
  sessionTranscriptPath,
  claudeBillingService,
  contextUsageService,
  stripHostTerminalEnv,
  findClaudePath,
  findLatestSessionId,
  latestTaskSession,
  isClaudeVersionAtLeast,
  requireSupportedClaude,
  buildClaudeEnv,
  buildSessionEnv,
  getDefaultEffort,
  isWorkspaceTrusted,
  removeLegacyFolderHooks,
  preGrantsProjectMcp,
  setCommitAttributionValue,
  sessionAttribution,
  buildTaskHooks,
  taskContextHook,
  CLI_PROBE_TIMEOUT_MS,
} from '@main/services/claude';
import { loadWorkspaceConfig } from '@main/services/projects';
import { app, type WebContents } from 'electron';
import { sendTo } from '@main/utils/broadcast';
import { devMemoryLog } from '@main/utils/devMemoryLog';
import { IpcError } from '@main/utils/errors';
import { TelemetryService } from '@main/services/telemetry';
import { activityMonitor } from './ActivityMonitor';
import { WorkspacePortsRuntime } from '@main/services/ports';
import { TerminalMirror } from './TerminalMirror';
import { createOutputBatcher, type OutputBatcher } from './ptyOutputBatcher';
import { terminalSnapshotService } from './TerminalSnapshotService';
import { ensureShellConfig, shellHistoryPath } from './ptyShellConfig';
import { supervisorService, DispatchError } from './SupervisorService';
import { createSessionOps, createStartIntents, SupersededStartError } from './sessionOps';
import { DISPATCH_TIMEOUT_MS, LIST_TIMEOUT_MS, RESOLVE_SESSION_BUDGET_MS } from './cliTimeouts';
import { activityFromSupervisor, buildSessionSettings, ExtraArgsError } from './supervisorSession';
import { parseUntrustedAddDir, parseUntrustedRoot } from '@main/claudeContract/supervisorOutput';
import { extraArgFlagNames, validateExtraArgs } from '@shared/extraArgs';
import { unreadableEnvMessage } from '@shared/taskEnv';
import type { TaskEffort } from '@shared/effort';
import { DatabaseService } from '@main/db';
import { TASK_SETTINGS_GENERATION, writeTaskSettings } from './taskSettings';
import { syncTaskSkills } from './taskSkills';
import { dropTaskInbox } from './taskInbox';
import type { PermissionMode, TaskModel } from '@shared/types';
import type { RendererSleepReason } from '@shared/pty';
import { ptyTaskId, sessionPtyId } from '@shared/ptyIds';

export type PtyKind = 'agent' | 'shell' | 'service';

// ── Session access port ──────────────────────────────────────
// control/taskAccess builds a task's Dash access; main.ts hands it in so
// services never import control/. Until then, sessions start without it.

/** What a task with Dash access needs in its session (control/taskAccess builds it). */
export interface SessionAccess {
  env: Record<string, string>;
  allow: string[];
  /** SessionStart hooks, for every source (startup, resume, clear, compact). */
  sessionStart: { type: 'command'; command: string }[];
  /** dashctl's own path, for a session whose PATH lacks it. */
  dashctl: string;
}

export interface SessionAccessPort {
  /** The task's access, or null without Dash access or before the control API runs. */
  sessionAccess(task: { id: string; dashAccess: boolean }): SessionAccess | null;
}

let sessionAccessPort: SessionAccessPort | null = null;

/** Called once from main.ts, before any task session starts. */
export function setSessionAccess(port: SessionAccessPort): void {
  sessionAccessPort = port;
}

interface PtyRecord {
  proc: IPty;
  cwd: string;
  isDirectSpawn: boolean;
  owner: WebContents | null;
  kind: PtyKind;
  taskId: string | null;
  featureId: string | null;
  /** Supervisor job the `claude attach` client is connected to (agent PTYs). */
  jobId: string | null;
  /**
   * Headless xterm fed every chunk, serialized on reattach so a fresh pane sees
   * output from while none was attached. Shell and service PTYs only: an agent
   * PTY is a `claude attach` client that repaints its screen on every attach.
   */
  mirror: TerminalMirror | null;
  /** Coalesces output into `pty:data:<id>` sends (see ptyOutputBatcher). */
  output: OutputBatcher | null;
}

const ptys = new Map<string, PtyRecord>();

/**
 * The record's batched `pty:data:<id>` sender, read at send time so a batch
 * goes to the owner of the moment. `onlyWhileCurrent`: drop a batch once the
 * record is no longer the id's (a replaced attach client printing as it
 * exits); every path that replaces or removes a record flushes it first.
 */
function outputFor(
  id: string,
  record: PtyRecord,
  opts: { onlyWhileCurrent?: boolean } = {},
): OutputBatcher {
  return createOutputBatcher((data) => {
    if (opts.onlyWhileCurrent && ptys.get(id) !== record) return;
    if (record.owner) sendTo(record.owner, `pty:data:${id}`, data);
  });
}

/** Persist a mirror's state to the snapshot files (sync — quit-safe). */
function persistMirrorSync(id: string, mirror: TerminalMirror): void {
  try {
    const data = mirror.serializeNow();
    if (!data) return;
    const { cols, rows } = mirror.dims();
    terminalSnapshotService
      .saveSnapshot(id, {
        version: 1,
        createdAt: new Date().toISOString(),
        cols,
        rows,
        data,
      })
      .catch(() => {
        // Persistence is best-effort (also: no `app` under test env).
      });
  } catch {
    // Persistence is best-effort.
  }
}

/** Detach, persist, and dispose a record's mirror (kill/exit paths). */
function persistAndDisposeMirror(id: string, record: PtyRecord): void {
  const mirror = record.mirror;
  record.mirror = null;
  if (!mirror) return;
  persistMirrorSync(id, mirror);
  mirror.dispose();
}

/** Serialize every live mirror to disk — before-quit + crash-resilience interval. */
export function persistAllMirrors(): void {
  for (const [id, record] of ptys) {
    if (record.mirror) persistMirrorSync(id, record.mirror);
  }
}

/**
 * Per-task first prompt, passed as the first dispatch's positional argument so
 * Claude Code submits it at start, with no keystroke injection after the spawn
 * (the ports migrate path). Single-use: the first dispatch consumes it.
 */
const pendingInitialPrompts = new Map<string, string>();

export function setInitialPrompt(taskId: string, prompt: string): void {
  pendingInitialPrompts.set(taskId, prompt);
}

/**
 * `claude --bg` refused `root`: its workspace trust prompt was never accepted
 * (the task's folder, or an `--add-dir` one). A background session cannot show
 * the prompt, so the pane runs it (runTrustPrompt) and starts again.
 */
export class UntrustedWorkspaceError extends Error {
  constructor(
    message: string,
    readonly root: string,
    readonly kind: 'workspace' | 'addDir' = 'workspace',
  ) {
    super(message);
    this.name = 'UntrustedWorkspaceError';
  }
}

/** The task's env holds values this build can't decrypt (another build's or
 *  machine's keychain): a dispatch or respawn waits for the person to enter them again. */
export class UnreadableTaskEnvError extends IpcError {
  constructor(keys: readonly string[]) {
    super(unreadableEnvMessage(keys), 'ENV_UNREADABLE');
    this.name = 'UnreadableTaskEnvError';
  }
}

/** The task's settings file couldn't be written: no dispatch or respawn without it. */
export class TaskSettingsError extends IpcError {
  constructor(cause: unknown) {
    super(
      `Dash couldn't write this task's session settings (${cause instanceof Error ? cause.message : String(cause)}), so its session wasn't started.`,
      'UNAVAILABLE',
    );
    this.name = 'TaskSettingsError';
  }
}

/** Tells the task list a task's view changed (taskEvents, a higher package). */
let taskListChanged: (projectId: string) => void = () => {};

/** Called once from main.ts, before any task session starts. */
export function setTaskListChanged(notify: (projectId: string) => void): void {
  taskListChanged = notify;
}

/** Tasks whose next dispatch starts a new conversation: restarted with no
 *  transcript to resume (restartTaskSession). Cleared by that dispatch. */
const freshStarts = new Set<string>();

/**
 * Whether the CLI takes `permissions.denyInsteadOfPrompting` (2.1.319, newer
 * than MIN_CLAUDE_VERSION). An older one isn't given the key: a settings key
 * it doesn't know may cost the whole file (env, dashctl), and it would only
 * prompt as before.
 */
function supportsDenyInsteadOfPrompting(): boolean {
  if (isClaudeVersionAtLeast(2, 1, 319)) return true;
  console.warn('[ptyManager] deny instead of prompting needs Claude Code 2.1.319 or later');
  return false;
}

/** Trust root per task whose last dispatch was refused as untrusted. */
const untrustedRoots = new Map<string, string>();

/** The trust root the task's last dispatch was refused for, if it still waits
 *  on Claude Code's trust prompt. */
export function getUntrustedRoot(taskId: string): string | undefined {
  return untrustedRoots.get(taskId);
}

/**
 * Whether the task is clear of the needs-trust mark; a root trusted since
 * (`claude` run there outside Dash) drops the mark.
 */
export async function recheckWorkspaceTrust(taskId: string): Promise<boolean> {
  const root = untrustedRoots.get(taskId);
  if (!root) return true;
  if (!(await isWorkspaceTrusted(root))) return false;
  if (untrustedRoots.get(taskId) === root) untrustedRoots.delete(taskId);
  return true;
}

function consumeInitialPrompt(taskId: string): string | undefined {
  const prompt = pendingInitialPrompts.get(taskId);
  if (prompt !== undefined) pendingInitialPrompts.delete(taskId);
  return prompt;
}

/** Test/cleanup hook: drop a stashed prompt without spawning. */
export function discardInitialPrompt(taskId: string): void {
  pendingInitialPrompts.delete(taskId);
}

// When true, `claude stop` every task session before quitting (setting
// `stopSessionsOnQuit`, default off: sessions outlive Dash by design).
let stopSessionsOnQuit = false;

export function setStopSessionsOnQuit(enabled: boolean): void {
  stopSessionsOnQuit = enabled;
}

export function setCommitAttribution(value: string | undefined): void {
  setCommitAttributionValue(value);
  let tasks: { id: string }[] = [];
  try {
    tasks = DatabaseService.getTasksWithSessions().filter((task) => !task.shelved);
  } catch (err) {
    console.error('[ptyManager] task lookup failed:', err);
  }
  for (const task of tasks) refreshTaskSettings(task.id);
}

/** Live PTYs by kind (the dev memory log). */
export function ptyCounts(): Record<PtyKind, number> {
  const counts: Record<PtyKind, number> = { agent: 0, shell: 0, service: 0 };
  for (const record of ptys.values()) counts[record.kind] += 1;
  return counts;
}

export function hasPty(id: string): boolean {
  return ptys.has(id);
}

/** The last `lines` lines a shell/service PTY shows, as plain text; null when
 *  there is no such PTY or it keeps no mirror (agent PTYs). */
export async function readPtyText(id: string, lines: number): Promise<string | null> {
  const mirror = ptys.get(id)?.mirror;
  return mirror ? mirror.toPlainText(lines) : null;
}

// Lazy-load node-pty to avoid native binding issues at startup
let ptyModule: typeof import('node-pty') | null = null;
let ptyLoadError: string | null = null;
function getPty() {
  if (ptyLoadError) {
    throw new Error(ptyLoadError);
  }
  if (!ptyModule) {
    try {
      ptyModule = require('node-pty');
    } catch (err) {
      ptyLoadError =
        `[native module] node-pty failed to load: ${String(err)}. ` +
        'Try rebuilding native modules: pnpm rebuild';
      throw new Error(ptyLoadError);
    }
  }
  return ptyModule!;
}

import { createBannerFilter } from './bannerFilter';
import { remoteControlService } from './RemoteControlService';

function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return false;
  }
}

/** What a task's settings file is built from: its row, and its env once decrypted. */
interface TaskSettingsSource {
  id: string;
  cwd: string;
  dashAccess: boolean;
  taskEnv: Record<string, string>;
  contextPrompt: string | null;
  denyInsteadOfPrompting: boolean;
}

/**
 * Write the task's settings file and return its path: everything its session
 * needs from Dash (env, dashctl access, the hooks and statusLine that report
 * it, its context on a reset, commit attribution). Throws when it can't.
 */
function writeSettingsFor(task: TaskSettingsSource): string {
  const dash =
    sessionAccessPort?.sessionAccess({ id: task.id, dashAccess: task.dashAccess }) ?? null;
  return writeTaskSettings(
    task.id,
    buildSessionSettings({
      allowTools: dash?.allow,
      // Dash's own last: a task's env never replaces its dashctl access.
      env: { ...buildSessionEnv(task.cwd, task.taskEnv), ...dash?.env },
      taskHooks: buildTaskHooks(task.id),
      attribution: sessionAttribution(),
      preGrantProjectMcp: preGrantsProjectMcp(task.cwd),
      sessionStart: dash?.sessionStart,
      onReset: task.contextPrompt ? [taskContextHook(task.contextPrompt)] : undefined,
      denyInsteadOfPrompting: task.denyInsteadOfPrompting && supportsDenyInsteadOfPrompting(),
    }),
  );
}

/**
 * Rewrite the settings file of a task that has a job, after a change to what
 * it holds (a linked item's context, commit attribution). Claude Code reads it
 * at the job's next respawn, not while the session runs. Skipped while an env
 * value can't be decrypted: the file the job has still holds it. Returns
 * whether it was written.
 */
export function refreshTaskSettings(taskId: string): boolean {
  try {
    const task = DatabaseService.getTask(taskId);
    if (!task?.jobId) return false;
    const taskEnv = DatabaseService.readTaskEnv(taskId);
    if (taskEnv.unreadable.length > 0) return false;
    writeSettingsFor({ ...task, cwd: task.path, taskEnv: taskEnv.env });
    return true;
  } catch (err) {
    console.error(`[ptyManager] settings file for task ${taskId} failed:`, err);
    return false;
  }
}

/**
 * Make sure the task has a live job under the supervisor and return its id:
 * dispatch (`claude --bg`) when it has none, the supervisor no longer lists it,
 * or it is still in the folder Dash moved the task out of. A dispatch resumes
 * the recorded session, else the last of the task's own.
 * `wakeStopped`: wake a listed job whose process is gone with `claude respawn`,
 * which keeps its dispatch options (a pane start needs none: attach wakes it).
 * `reload`: respawn a running one too, if it is idle.
 */
async function ensureTaskSession(opts: {
  id: string;
  cwd: string;
  name: string;
  permissionMode?: PermissionMode;
  model?: TaskModel;
  previousPath?: string | null;
  jobId: string | null;
  sessionId: string | null;
  /** From the task row at this call, so a restart after toggling picks it up. */
  dashAccess: boolean;
  /** The person's own flags, as typed (buildDispatchArgs checks them). */
  extraArgs: string | null;
  addDirs: string[];
  /** The task's own; null → Settings → Claude's default at this start. */
  effort: TaskEffort | null;
  agent: string | null;
  /** The project's (`.dash/config.json` session.appendSystemPrompt), read at this start. */
  appendSystemPrompt?: string;
  /** The task's own env vars, for its settings file. */
  taskEnv: Record<string, string>;
  /** Its vars Dash can't decrypt: no dispatch or respawn until they are entered again. */
  unreadableEnv: string[];
  /** The task's context, re-injected on clear and compact (taskContextHook). */
  contextPrompt: string | null;
  denyInsteadOfPrompting: boolean;
  /** The dispatch process's env (buildClaudeEnv). */
  env: Record<string, string>;
  wakeStopped?: boolean;
  /** Restart a running job in place when it is between turns, so it reads its settings file again. */
  reload?: boolean;
  /** The start's deadline (sessionOps): aborts the CLI call in flight. */
  signal: AbortSignal;
}): Promise<string> {
  opts.signal.throwIfAborted();
  const dash =
    sessionAccessPort?.sessionAccess({ id: opts.id, dashAccess: opts.dashAccess }) ?? null;
  // Before any respawn or dispatch: the job reads it on each. Not without
  // every env value: a live job keeps the file it has, which holds them.
  let settings: { path: string } | { error: unknown } | null = null;
  if (opts.unreadableEnv.length === 0) {
    try {
      settings = { path: writeSettingsFor(opts) };
    } catch (error) {
      console.error(`[ptyManager] settings file for task ${opts.id} failed:`, error);
      settings = { error };
    }
  }
  const refuseUnreadableEnv = () => {
    if (opts.unreadableEnv.length > 0) throw new UnreadableTaskEnvError(opts.unreadableEnv);
  };
  const startedOnCurrentSettings = () =>
    DatabaseService.setTaskSettingsGeneration(opts.id, TASK_SETTINGS_GENERATION);
  // A session started without its file would run unseen by Dash: no hooks, no
  // env, no dashctl. A live job is left alone: it runs on the file it read.
  const refuseUnwrittenSettings = () => {
    refuseUnreadableEnv();
    if (settings && 'error' in settings) throw new TaskSettingsError(settings.error);
  };
  // The skills Dash writes into the checkout: dashctl's while access is on
  // (never without the control API), and how to send the Dash team feedback.
  try {
    syncTaskSkills(opts.cwd, {
      dashAccess: opts.dashAccess && sessionAccessPort !== null,
      dashctl: dash?.dashctl ?? null,
      dashVersion: app.getVersion(),
    });
  } catch (err) {
    console.warn(`[ptyManager] skills for task ${opts.id} failed:`, err);
  }
  opts.signal.throwIfAborted();
  let resumeSessionId = opts.sessionId;
  if (opts.jobId) {
    let row;
    try {
      row = await supervisorService.find(opts.jobId, { signal: opts.signal });
    } catch (err) {
      opts.signal.throwIfAborted();
      console.warn(
        `[ptyManager] supervisor listing failed; assuming job ${opts.jobId} is live`,
        err,
      );
      return opts.jobId;
    }
    // Only a job still in the folder Dash moved the task out of is replaced.
    // Its cwd alone doesn't say that: it follows the session into a worktree
    // it enters (verified live, 2.1.337), and that job is still the task's.
    const leftBehind = !!row && !!opts.previousPath && samePath(row.cwd, opts.previousPath);
    if (row && !leftBehind) {
      const asleep = row.pid === undefined || row.state === 'stopped';
      // A reload only between turns: a respawn drops the turn in flight
      // (verified live, 2.1.337).
      const respawn = asleep
        ? opts.wakeStopped
        : opts.reload && activityFromSupervisor(row).state === 'idle';
      if (respawn) {
        refuseUnwrittenSettings();
        await supervisorService.respawn(opts.jobId, { signal: opts.signal });
        if (asleep && unwanted(opts.signal)) {
          // Nothing will attach to it: back to sleep, as it was.
          await supervisorService.stop(opts.jobId).catch(() => {});
          throw unwantedError(opts.id, opts.signal);
        }
        TelemetryService.capture(asleep ? 'session_woken' : 'session_reloaded');
        devMemoryLog.event(asleep ? 'session.woke' : 'session.reloaded', { taskId: opts.id });
      }
      // A stopped job reads the file as it wakes, whoever wakes it. One only
      // missing its process may be starting on the file as it was.
      if ((respawn || row.state === 'stopped') && settings && 'path' in settings) {
        startedOnCurrentSettings();
      }
      return opts.jobId;
    }
    refuseUnwrittenSettings();
    if (row) {
      // The supervisor would refuse a resume there ("working directory no
      // longer exists") and queue the prompt. Drop it.
      resumeSessionId = row.sessionId ?? resumeSessionId;
      await supervisorService.stop(opts.jobId, { signal: opts.signal }).catch(() => {});
      await supervisorService.remove(opts.jobId, { signal: opts.signal }).catch(() => {});
      opts.signal.throwIfAborted();
    }
  }
  refuseUnwrittenSettings();
  // After a restart that found no transcript to resume, start fresh. If not,
  // the task goes on in the last of its own sessions. Only a task with none
  // recorded takes the folder's newest transcript, and never in a folder
  // other tasks share: that one may be theirs.
  if (!resumeSessionId && !freshStarts.has(opts.id)) {
    const task = { id: opts.id, path: opts.cwd, previousPath: opts.previousPath ?? null };
    const own = DatabaseService.getTaskSessions(opts.id);
    if (own.length > 0) resumeSessionId = latestTaskSession(task, own);
    else if (!DatabaseService.sharesTranscriptDir(task)) {
      resumeSessionId = findLatestSessionId(opts.cwd, opts.previousPath);
    }
  }
  const prompt = consumeInitialPrompt(opts.id);
  const effort = opts.effort ?? getDefaultEffort();
  let dispatched;
  try {
    dispatched = await supervisorService.dispatch(
      {
        cwd: opts.cwd,
        name: opts.name,
        permissionMode: opts.permissionMode,
        model: opts.model,
        prompt,
        resumeSessionId,
        settingsPath: settings && 'path' in settings ? settings.path : undefined,
        extraArgs: opts.extraArgs,
        addDirs: opts.addDirs,
        effort,
        appendSystemPrompt: opts.appendSystemPrompt,
        agent: opts.agent,
        env: opts.env,
      },
      { signal: opts.signal },
    );
  } catch (err) {
    // Extra arguments Dash refuses: nothing was dispatched, so the first
    // prompt waits for the start that follows the fix.
    if (err instanceof ExtraArgsError) {
      if (prompt !== undefined) setInitialPrompt(opts.id, prompt);
      throw err;
    }
    if (!(err instanceof DispatchError)) throw err;
    const root = parseUntrustedRoot(err.output);
    const addDir = root ? null : parseUntrustedAddDir(err.output);
    if (!root && !addDir) throw err;
    // No job was created, so the first prompt is still unsent: keep it for
    // the dispatch that follows the trust prompt.
    if (prompt !== undefined) setInitialPrompt(opts.id, prompt);
    if (addDir) {
      console.warn(
        `[ptyManager] task ${opts.id}: Claude Code refused the added folder ${addDir} as untrusted`,
      );
      untrustedRoots.set(opts.id, addDir);
      throw new UntrustedWorkspaceError(
        `Claude Code doesn't trust ${addDir}, a folder this task adds. Accept its trust prompt for the folder, or remove it in Task settings → Advanced → Folders.`,
        addDir,
        'addDir',
      );
    }
    untrustedRoots.set(opts.id, root!);
    throw new UntrustedWorkspaceError(err.message, root!);
  }
  const { jobId, sessionId } = dispatched;
  if (unwanted(opts.signal)) {
    // Landed after the start's deadline or the quit: whatever ran since did
    // not see this job, so it is never recorded. Undo it, and keep its first
    // prompt for the start that follows (unless the task is gone).
    await supervisorService.stop(jobId).catch(() => {});
    await supervisorService.remove(jobId).catch(() => {});
    if (prompt !== undefined && DatabaseService.getTask(opts.id)) setInitialPrompt(opts.id, prompt);
    throw unwantedError(opts.id, opts.signal);
  }
  const extra = validateExtraArgs(opts.extraArgs);
  devMemoryLog.event('session.started', { taskId: opts.id, resumed: Boolean(resumeSessionId) });
  TelemetryService.capture('session_started', {
    resumed: Boolean(resumeSessionId),
    model: opts.model ?? 'default',
    permission_mode: opts.permissionMode ?? 'default',
    effort: effort ?? 'default',
    // Flag names only, never their values (paths, prompts); '' for none.
    extra_flags: extraArgFlagNames(extra.args).join(','),
  });
  // The supervisor accepted the folder, so it is trusted now (trusted outside
  // Dash, or after the trust prompt).
  untrustedRoots.delete(opts.id);
  freshStarts.delete(opts.id);
  DatabaseService.setTaskSession(opts.id, { jobId, sessionId: sessionId ?? resumeSessionId });
  startedOnCurrentSettings();
  // The first prompt starts a turn, but no hook has spoken yet: without this
  // the entry reads idle until the first one lands (tasks.wait would return at
  // once). A lost hook is corrected by the supervisor reconcile and the
  // safety valve, as for any busy state.
  if (prompt !== undefined) activityMonitor.setBusy(opts.id);
  return jobId;
}

/**
 * Spawn a `claude attach <jobId>` client in a PTY. The session process
 * belongs to the supervisor; this client only renders it, so killing the PTY
 * (task switch, renderer reload, quit) never touches the session.
 */
function spawnAttach(options: {
  id: string;
  jobId: string;
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string>;
  claudePath: string;
  taskId: string | null;
  sender?: WebContents;
}): PtyRecord {
  const pty = getPty();
  const args = ['attach', options.jobId];
  // On Windows, .cmd files must be invoked through cmd.exe
  const spawnFile = process.platform === 'win32' ? 'cmd.exe' : options.claudePath;
  const spawnArgs = process.platform === 'win32' ? ['/c', options.claudePath, ...args] : args;

  const proc = pty.spawn(spawnFile, spawnArgs, {
    name: 'xterm-256color',
    cols: options.cols,
    rows: options.rows,
    cwd: options.cwd,
    env: options.env,
  });

  const record: PtyRecord = {
    proc,
    cwd: options.cwd,
    isDirectSpawn: true,
    owner: options.sender || null,
    kind: 'agent',
    taskId: options.taskId,
    featureId: null,
    jobId: options.jobId,
    mirror: null,
    output: null,
  };
  // A client spawned for this id while the caller awaited the session (two
  // pane starts at once) is replaced, not orphaned. Its own exit handler
  // checks identity, so it leaves the new one alone.
  const previous = ptys.get(options.id);
  if (previous) {
    teardownRecord(options.id, previous);
    void endPty(previous);
  }
  ptys.set(options.id, record);
  devMemoryLog.event('attach.spawned', { id: options.id });
  // A client being killed (hibernated, replaced) can still print while it
  // exits; that output must not reach the pane's next client.
  const output = (record.output = outputFor(options.id, record, { onlyWhileCurrent: true }));

  // Forward output to renderer, replacing the Claude logo with "7" art. The
  // activity clock and the remote-control watcher hear every chunk as it
  // lands; only the IPC send is batched.
  const bannerFilter = createBannerFilter((filtered: string) => output.push(filtered));

  proc.onData((data: string) => {
    bannerFilter(data);
    if (options.taskId) activityMonitor.noteData(options.taskId);
    remoteControlService.onPtyData(options.id, data);
  });

  proc.onExit(({ exitCode, signal }: { exitCode: number; signal?: number }) => {
    devMemoryLog.event('attach.exited', { id: options.id, exitCode });
    // Skip if this PTY was replaced by a new attach (kill+restart on reattach)
    if (ptys.get(options.id) !== record) return;
    // The attach client exited (Esc out of agent view, Ctrl+Z, or the session
    // process went away). The session and its activity entry live on; only
    // the client-side registrations go.
    remoteControlService.unregister(options.id);
    output.flush();
    if (record.owner) sendTo(record.owner, `pty:exit:${options.id}`, { exitCode, signal });
    ptys.delete(options.id);
  });

  return record;
}

/**
 * Dash's resolved theme, as the renderer reports it at boot and on change (a
 * pane start's own isDark also lands here). A start with no pane (the control
 * API) uses it: Dash's theme is not the OS theme, and the env is frozen into
 * the job, so guessing wrong would stick for the session's life.
 */
let lastIsDark = true;

export function setAppIsDark(isDark: boolean): void {
  lastIsDark = isDark;
}

type TaskSessionStart = {
  jobId: string;
  cwd: string;
  env: Record<string, string>;
  claudePath: string;
};

/** The project's `session.appendSystemPrompt`, read fresh at each start; none on a read error. */
function projectAppendSystemPrompt(projectId: string): string | undefined {
  try {
    const project = DatabaseService.getProjects().find((p) => p.id === projectId);
    return project ? loadWorkspaceConfig(project.path)?.session?.appendSystemPrompt : undefined;
  } catch (err) {
    console.warn('[ptyManager] could not read the project session config:', err);
    return undefined;
  }
}

/**
 * How long a session start may take: each CLI timeout along a healthy start's
 * longest path (the first start's probes, a moved job's find, stop and rm, a
 * dispatch and its session-id lookup). A stop or delete waits at most this long.
 */
export const START_DEADLINE_MS =
  2 * CLI_PROBE_TIMEOUT_MS + 3 * LIST_TIMEOUT_MS + DISPATCH_TIMEOUT_MS + RESOLVE_SESSION_BUDGET_MS;

/** A restart-and-start: the restart's find, stop and rm, then a whole start. */
const RESTART_START_DEADLINE_MS = 3 * LIST_TIMEOUT_MS + START_DEADLINE_MS;

/** Every task's session lifecycle, one op at a time (start, stop, remove, restart). */
const sessionOps = createSessionOps<TaskSessionStart>({ startDeadlineMs: START_DEADLINE_MS });

/**
 * Set by killAll. With `stopSessionsOnQuit` on, a start still in flight then
 * must not leave a job behind; off (the default), sessions outlive Dash, so
 * a job that lands in the exit window is recorded as usual.
 */
let quitting = false;

/**
 * `work`, unless `signal` aborts first: for a start's awaits on what takes no
 * signal (the shared CLI probe). Throws the signal's reason, once aborted, even
 * when `work` settled first.
 */
async function untilAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
    signal.throwIfAborted();
  }
}

/** Whether a start's CLI result arrived too late to keep (its deadline, a stopping quit). */
function unwanted(signal: AbortSignal): boolean {
  return signal.aborted || (quitting && stopSessionsOnQuit);
}

function unwantedError(taskId: string, signal: AbortSignal): Error {
  return signal.aborted && signal.reason instanceof Error
    ? signal.reason
    : new SupersededStartError(taskId);
}

/** Per PTY id, the starts in flight: a kill (killPty) supersedes them. */
const startIntents = createStartIntents();

/**
 * Make sure the task's session runs under the supervisor, reading everything
 * from the task row; no PTY. Shared by the pane (startDirectPty) and headless
 * starts. Throws UntrustedWorkspaceError when the folder needs the trust
 * prompt, and an UNSUPPORTED_CLI IpcError on a missing or too-old CLI.
 */
function ensureTaskSessionFor(
  taskId: string,
  opts: { isDark?: boolean; wakeStopped?: boolean },
): Promise<TaskSessionStart> {
  return sessionOps.start(taskId, (signal) => startTaskSessionNow(taskId, opts, signal));
}

async function startTaskSessionNow(
  taskId: string,
  opts: { isDark?: boolean; wakeStopped?: boolean; reload?: boolean },
  signal: AbortSignal,
): Promise<TaskSessionStart> {
  // Hard floor: never start a task session on a missing or too-old CLI.
  // After every await: a start past its deadline touches nothing more.
  await untilAborted(signal, requireSupportedClaude());
  const task = DatabaseService.getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  // Never a session quietly missing a secret it was given.
  const taskEnv = DatabaseService.readTaskEnv(taskId);
  // The read notes which values don't decrypt: the task list shows a change.
  const wasUnreadable = Object.keys(task.env).filter((k) => task.env[k] === 'unreadable');
  if (wasUnreadable.join('\0') !== taskEnv.unreadable.join('\0')) {
    taskListChanged(task.projectId);
  }

  const claudePath = await untilAborted(signal, findClaudePath());
  if (!claudePath) {
    throw new IpcError(
      'Claude CLI not found. Install with: npm install -g @anthropic-ai/claude-code',
      'UNSUPPORTED_CLI',
    );
  }

  if (opts.isDark !== undefined) lastIsDark = opts.isDark;
  const env = buildClaudeEnv(opts.isDark ?? lastIsDark, task.path);

  removeLegacyFolderHooks(task.path);
  const hadActivity = activityMonitor.has(taskId);
  activityMonitor.ensure(taskId);
  const wasShelved = DatabaseService.isTaskShelved(task);

  try {
    const jobId = await ensureTaskSession({
      id: taskId,
      cwd: task.path,
      name: task.name,
      permissionMode: task.permissionMode,
      model: task.model,
      previousPath: task.previousPath,
      jobId: task.jobId,
      sessionId: task.sessionId,
      dashAccess: task.dashAccess,
      extraArgs: task.extraArgs,
      addDirs: task.addDirs,
      effort: task.effort,
      appendSystemPrompt: projectAppendSystemPrompt(task.projectId),
      agent: task.agent,
      taskEnv: taskEnv.env,
      unreadableEnv: taskEnv.unreadable,
      contextPrompt: task.contextPrompt,
      denyInsteadOfPrompting: task.denyInsteadOfPrompting,
      env,
      wakeStopped: opts.wakeStopped,
      reload: opts.reload,
      signal,
    });
    if (!wasShelved) await reapIfClosed(taskId, jobId);
    // The env the session signs in with: the dispatch's, and its settings file's.
    claudeBillingService.refresh(taskId, task.path, {
      ...env,
      ...buildSessionEnv(task.path, taskEnv.env),
    });
    return { jobId, cwd: task.path, env, claudePath };
  } catch (err) {
    // No session started: drop the entry made above, or the task shows an
    // idle dot for a session that does not exist (nothing would correct it —
    // the supervisor poll only covers tasks with a job).
    if (!hadActivity) activityMonitor.unregister(taskId);
    throw err;
  }
}

/**
 * After every start: a task deleted or shelved meanwhile must not keep a running
 * session. Catches what doesn't wait on sessionOps (a project archive stops only
 * tasks that already have a job). A deleted task's job is forgotten, a shelved
 * one's only stopped, so a restore resumes it; the start is refused.
 */
async function reapIfClosed(taskId: string, jobId: string): Promise<void> {
  const task = DatabaseService.getTask(taskId);
  if (task && !DatabaseService.isTaskShelved(task)) return;
  await supervisorService.stop(jobId).catch(() => {});
  if (task) {
    DatabaseService.markTaskSessionStopped(taskId);
  } else {
    await supervisorService.remove(jobId).catch(() => {});
  }
  throw new SupersededStartError(taskId);
}

/**
 * Start the task's session without attaching to it (the control API, a task
 * nobody has open), waking a stopped job. An untrusted folder is not an error here: the result names
 * the trust root, the first prompt is kept, and opening the task in Dash runs
 * the trust prompt. `isDark` defaults to the last pane start's.
 */
export async function startTaskSession(
  taskId: string,
  opts: { isDark?: boolean } = {},
): Promise<{ jobId: string } | { needsTrust: string }> {
  try {
    const { jobId } = await ensureTaskSessionFor(taskId, { ...opts, wakeStopped: true });
    return { jobId };
  } catch (err) {
    if (err instanceof UntrustedWorkspaceError) return { needsTrust: err.root };
    throw err;
  }
}

/**
 * Open the task's session in a PTY: start it, then `claude attach`. A second
 * call for the id replaces the attach client, which repaints (no mirror). Throws
 * UntrustedWorkspaceError (the pane runs the trust prompt), or
 * SupersededStartError when the id is killed meanwhile (the session runs on).
 */
export async function startDirectPty(options: {
  id: string;
  cols: number;
  rows: number;
  isDark?: boolean;
  sender?: WebContents;
}): Promise<{
  reattached: boolean;
  isDirectSpawn: boolean;
  jobId: string;
}> {
  const page = pageOf(options.sender);
  const intent = startIntents.begin(options.id);
  try {
    const existing = ptys.get(options.id);
    if (existing) {
      // A shell PTY at the task id (stray) or a previous attach client: either
      // way the new attach replaces it.
      await killPtyInternal(options.id);
    }

    const { jobId, cwd, env, claudePath } = await ensureTaskSessionFor(options.id, {
      isDark: options.isDark,
    });
    assertSamePage(options.sender, page);
    startIntents.assertWanted(intent);

    spawnAttach({
      id: options.id,
      jobId,
      cwd,
      cols: options.cols,
      rows: options.rows,
      env,
      claudePath,
      taskId: options.id,
      sender: options.sender,
    });

    return { reattached: false, isDirectSpawn: true, jobId };
  } finally {
    startIntents.end(intent);
  }
}

const TRUST_POLL_MS = 500;

/**
 * Show Claude Code's workspace trust prompt in the task pane (plain `claude` in
 * the trust root). True once accepted: the prompt is then closed without an exit
 * event so the pane can start the session in its place. False when it exits or
 * is killed first.
 */
export async function runTrustPrompt(options: {
  id: string;
  cols: number;
  rows: number;
  isDark?: boolean;
  sender?: WebContents;
}): Promise<boolean> {
  const root = untrustedRoots.get(options.id);
  if (!root) return false;
  const page = pageOf(options.sender);
  const intent = startIntents.begin(options.id);
  try {
    if (await isWorkspaceTrusted(root)) {
      untrustedRoots.delete(options.id);
      return true;
    }
    const claudePath = await findClaudePath();
    if (!claudePath) return false;
    await killPtyInternal(options.id);
    assertSamePage(options.sender, page);
    // Killed while it awaited: the user left the task, which is a decline.
    if (intent.superseded) return false;
    // Awaited, so the intent lasts as long as the prompt does.
    return await showTrustPrompt(options, root, claudePath);
  } finally {
    startIntents.end(intent);
  }
}

/** runTrustPrompt's prompt process, once it is still wanted. */
function showTrustPrompt(
  options: { id: string; cols: number; rows: number; isDark?: boolean; sender?: WebContents },
  root: string,
  claudePath: string,
): Promise<boolean> {
  const proc = getPty().spawn(claudePath, [], {
    name: 'xterm-256color',
    cols: options.cols,
    rows: options.rows,
    cwd: root,
    env: buildClaudeEnv(options.isDark ?? true, root),
  });
  // Agent kind keeps teardown off the task's activity entry; no task id, so
  // keystrokes here never count as an interrupt.
  const record: PtyRecord = {
    proc,
    cwd: root,
    isDirectSpawn: false,
    owner: options.sender ?? null,
    kind: 'agent',
    taskId: null,
    featureId: null,
    jobId: null,
    mirror: null,
    output: null,
  };
  ptys.set(options.id, record);
  const output = (record.output = outputFor(options.id, record));
  proc.onData((data: string) => output.push(data));

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (trusted: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      output.flush();
      if (ptys.get(options.id) === record) ptys.delete(options.id);
      if (trusted) {
        untrustedRoots.delete(options.id);
        void endPty(record);
      }
      resolve(trusted);
    };
    const poll = setInterval(() => {
      void isWorkspaceTrusted(root).then((trusted) => {
        if (trusted) settle(true);
      });
    }, TRUST_POLL_MS);
    proc.onExit(() => settle(false));
  });
}

/**
 * Attach to a session that belongs to no task (started outside Dash). No
 * hooks are written — the worktree's settings file is not Dash's to edit.
 */
export async function startSessionAttach(options: {
  jobId: string;
  cwd: string;
  cols: number;
  rows: number;
  isDark?: boolean;
  sender?: WebContents;
}): Promise<{ id: string }> {
  const id = sessionPtyId(options.jobId);
  const page = pageOf(options.sender);
  const intent = startIntents.begin(id);
  try {
    if (ptys.has(id)) await killPtyInternal(id);
    const claudePath = await findClaudePath();
    if (!claudePath) {
      throw new IpcError(
        'Claude CLI not found. Install with: npm install -g @anthropic-ai/claude-code',
        'UNSUPPORTED_CLI',
      );
    }
    assertSamePage(options.sender, page);
    startIntents.assertWanted(intent);
    spawnAttach({
      id,
      jobId: options.jobId,
      cwd: options.cwd,
      cols: options.cols,
      rows: options.rows,
      env: buildClaudeEnv(options.isDark ?? true),
      claudePath,
      taskId: null,
      sender: options.sender,
    });
    return { id };
  } finally {
    startIntents.end(intent);
  }
}

/** Why a session was put to sleep (`session_slept.reason`, docs/telemetry.md). */
export type SleepReason = RendererSleepReason | 'task_archived' | 'project_archived' | 'quit';

/**
 * Stop the task's session (`claude stop`); the attach client goes with it. A
 * start in flight is waited for first (sessionOps), so the job it is about to
 * record is the one stopped.
 */
export function stopTaskSession(taskId: string, reason: SleepReason): Promise<void> {
  return sessionOps.run(taskId, 'stop', () => stopTaskSessionNow(taskId, reason));
}

async function stopTaskSessionNow(taskId: string, reason: SleepReason): Promise<void> {
  dropTaskInbox(taskId);
  await killPtyInternal(taskId, { notifyOwner: true });
  const task = DatabaseService.getTask(taskId);
  if (!task?.jobId) return;
  await supervisorService.stop(task.jobId);
  DatabaseService.markTaskSessionStopped(taskId);
  TelemetryService.capture('session_slept', { reason });
  devMemoryLog.event('session.slept', { taskId, reason });
}

/**
 * Forget the task's session (`claude stop` + `claude rm`; the transcript is
 * kept). Task delete uses this; the next open of an archived-then-restored
 * task starts a fresh job that resumes the recorded session id. Waits for a
 * start in flight first, as stopTaskSession does.
 */
export function removeTaskSession(taskId: string): Promise<void> {
  return sessionOps.run(taskId, 'remove', () => removeTaskSessionNow(taskId));
}

async function removeTaskSessionNow(taskId: string): Promise<void> {
  dropTaskInbox(taskId);
  await killPtyInternal(taskId);
  const task = DatabaseService.getTask(taskId);
  try {
    if (!task?.jobId) return;
    await supervisorService.stop(task.jobId).catch(() => {});
    await supervisorService.remove(task.jobId);
    DatabaseService.setTaskSession(taskId, { jobId: null, sessionId: task.sessionId });
  } finally {
    // Last: a listing during the stop or rm can make the entry again.
    activityMonitor.unregister(taskId);
    contextUsageService.forgetModel(taskId);
    claudeBillingService.forget(taskId);
  }
}

/** Whether the task's session is being removed (isHookTarget refuses its hooks). */
export function isRemovingSession(taskId: string): boolean {
  return sessionOps.isRemoving(taskId);
}

/**
 * Re-dispatch the task's session for a changed environment: stop and rm the
 * job, so the next start resumes the session id in a fresh one (`fresh`: a new
 * conversation). A start in flight is waited for, then its job restarted.
 */
export function restartTaskSession(taskId: string, opts: { fresh?: boolean } = {}): Promise<void> {
  return sessionOps.run(taskId, 'restart', () => restartTaskSessionNow(taskId, opts));
}

async function restartTaskSessionNow(
  taskId: string,
  opts: { reattach?: boolean; fresh?: boolean; signal?: AbortSignal } = {},
): Promise<void> {
  const call = { signal: opts.signal };
  // The next session reports its own inbox and mode at SessionStart, and its
  // model at its first status line: it may run another (a model change restarts).
  dropTaskInbox(taskId);
  activityMonitor.clearPermissionMode(taskId);
  contextUsageService.forgetModel(taskId);
  await killPtyInternal(taskId, { notifyOwner: true, reattach: opts.reattach });
  const task = DatabaseService.getTask(taskId);
  if (!task) return;
  if (!task.jobId) {
    // No job to stop; a fresh start still mustn't resume the recorded (or
    // the folder's newest) conversation.
    if (opts.fresh) {
      freshStarts.add(taskId);
      DatabaseService.setTaskSession(taskId, { jobId: null, sessionId: null });
    }
    return;
  }
  let sessionId = task.sessionId;
  try {
    sessionId = (await supervisorService.find(task.jobId, call))?.sessionId ?? sessionId;
  } catch {
    // Listing unavailable — the recorded id is the best we have.
  }
  // Asked to, or a session that never took a turn: it has no transcript, and
  // `--resume` of it fails the job ("source session … not found").
  if (
    opts.fresh ||
    (sessionId && !fs.existsSync(sessionTranscriptPath({ ...task, jobId: null, sessionId })!))
  ) {
    sessionId = null;
    freshStarts.add(taskId);
  }
  // A new conversation: the old one's context and cost no longer apply.
  if (opts.fresh) contextUsageService.unregister(taskId);
  await supervisorService.stop(task.jobId, call).catch(() => {});
  await supervisorService.remove(task.jobId, call).catch(() => {});
  opts.signal?.throwIfAborted();
  DatabaseService.setTaskSession(taskId, { jobId: null, sessionId });
  TelemetryService.capture('session_restarted');
}

/**
 * Restart the task's session and start it again as one session start (the
 * control API's tasks.restart). An open pane is told to re-attach, and its
 * start waits for this one, so it attaches to the fresh job. `fresh` starts
 * a new conversation; `prompt` is submitted as the new job's first message.
 */
export async function restartAndStartTaskSession(
  taskId: string,
  opts: { fresh?: boolean; prompt?: string } = {},
): Promise<{ jobId: string } | { needsTrust: string }> {
  try {
    const { jobId } = await sessionOps.queueStart(
      taskId,
      async (signal) => {
        await restartTaskSessionNow(taskId, { reattach: true, fresh: opts.fresh, signal });
        if (opts.prompt) setInitialPrompt(taskId, opts.prompt);
        return startTaskSessionNow(taskId, {}, signal);
      },
      { deadlineMs: RESTART_START_DEADLINE_MS },
    );
    return { jobId };
  } catch (err) {
    if (err instanceof UntrustedWorkspaceError) return { needsTrust: err.root };
    throw err;
  }
}

/**
 * Restart the task's job in place (`claude respawn`) so it reads its settings
 * file again: same job, conversation and folder (verified live, 2.1.337). Only
 * a job between turns; one that is working or asking is left as it is. An
 * open pane re-attaches.
 */
export async function reloadTaskSession(taskId: string): Promise<void> {
  await sessionOps.queueStart(
    taskId,
    async (signal) => {
      await killPtyInternal(taskId, { notifyOwner: true, reattach: true });
      return startTaskSessionNow(taskId, { reload: true }, signal);
    },
    { deadlineMs: RESTART_START_DEADLINE_MS },
  );
}

type PtyExit = { exitCode: number; signal?: number };

/**
 * Register a spawned plain PTY (a shell or a command; not Claude's) and wire
 * its output and exit. The mirror always consumes, so output from before any
 * renderer attaches (a service's startup banner) is recovered on reattach.
 */
function trackPty(id: string, record: PtyRecord, onExit?: (info: PtyExit) => void): void {
  ptys.set(id, record);
  const output = (record.output = outputFor(id, record));
  record.proc.onData((data: string) => {
    record.mirror?.write(data);
    output.push(data);
  });
  record.proc.onExit(({ exitCode, signal }: PtyExit) => {
    // Replaced by a new spawn (kill and restart on reattach).
    if (ptys.get(id) !== record) return;
    output.flush();
    if (record.owner) sendTo(record.owner, `pty:exit:${id}`, { exitCode, signal });
    persistAndDisposeMirror(id, record);
    ptys.delete(id);
    onExit?.({ exitCode, signal });
  });
}

/** Spawn an interactive shell (fallback path). */
export async function startPty(options: {
  id: string;
  cwd: string;
  cols: number;
  rows: number;
  sender?: WebContents;
}): Promise<{ reattached: boolean; isDirectSpawn: boolean; serializedState?: string }> {
  // Re-attach to existing PTY (e.g., after renderer reload)
  const existing = ptys.get(options.id);
  if (existing) {
    // Serialize BEFORE claiming the owner: a chunk arriving mid-serialize
    // lands in the mirror only (next output repaints it) — never duplicated.
    const serializedState = existing.mirror ? await existing.mirror.serialize() : undefined;
    // Batched output already in the mirror goes to the old owner, as it would
    // have unbatched; the new one gets it in the serialized state.
    existing.output?.flush();
    existing.owner = options.sender || null;
    return { reattached: true, isDirectSpawn: existing.isDirectSpawn, serializedState };
  }

  const pty = getPty();

  // The task id lets listForTask find this PTY without prefix matching, and
  // gives the shell the task's history file.
  const shellTaskId = ptyTaskId(options.id) ?? options.id;

  const isWin = process.platform === 'win32';
  const shell = isWin ? 'powershell.exe' : process.env.SHELL || '/bin/bash';
  // Interactive, NOT login. The login files (.zprofile/.zlogin) add ~0.5s to
  // every fresh shell's first paint, and their main payload — PATH — is already
  // merged into process.env by fixPath() at boot (which runs `zsh -ilc`), so the
  // spawned shell inherits it. Skipping login trims the startup without losing PATH.
  const args = isWin ? ['-NoLogo'] : ['-i'];

  // Clean environment for shell. stripHostTerminalEnv drops the identity of the
  // terminal Dash was launched from (dev only) so this shell doesn't boot that
  // terminal's shell integration and report itself as one of its sessions.
  const env = stripHostTerminalEnv({ ...process.env });
  // Remove Electron packaging artifacts
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;

  if (!isWin) {
    // Enable macOS zsh OSC 7 cwd reporting (sources /etc/zshrc_Apple_Terminal)
    if (process.platform === 'darwin') {
      env.TERM_PROGRAM = 'Apple_Terminal';
    }

    // Inject custom prompt for zsh via ZDOTDIR
    if (shell.endsWith('/zsh') || shell === 'zsh') {
      env.ZDOTDIR = ensureShellConfig();
    }

    // Per-task command history. zsh picks DASH_HISTFILE up at the end of the
    // Dash rc wrapper; bash honours HISTFILE from the environment unless the
    // user's .bashrc overrides it.
    const historyFile = shellHistoryPath(shellTaskId);
    env.DASH_HISTFILE = historyFile;
    if (shell.endsWith('/bash') || shell === 'bash') env.HISTFILE = historyFile;
  }

  // The task's port env, as for direct PTYs: the drawer shares its worktree.
  // No RESERVED_ENV_KEYS guard: the allocator's allowlist already excludes them.
  for (const [key, value] of Object.entries(WorkspacePortsRuntime.getEnvForWorktree(options.cwd))) {
    env[key] = value;
  }

  const proc = pty.spawn(shell, args, {
    name: 'xterm-256color',
    cols: options.cols,
    rows: options.rows,
    cwd: options.cwd,
    env: env as Record<string, string>,
  });

  const record: PtyRecord = {
    proc,
    cwd: options.cwd,
    isDirectSpawn: false,
    owner: options.sender || null,
    kind: 'shell',
    taskId: shellTaskId,
    featureId: null,
    jobId: null,
    mirror: new TerminalMirror(options.cols, options.rows),
    output: null,
  };

  // Shell PTYs are not tracked by ActivityMonitor: only direct-spawn (Claude)
  // PTYs surface activity state to the renderer.
  trackPty(options.id, record);
  return { reattached: false, isDirectSpawn: false };
}

const SUBMIT_ENTER_DELAY_MS = 100;

/**
 * Type `payload` into an agent PTY, then press Enter separately 100 ms later,
 * so Claude Code's input handler takes the keystroke as its own event instead
 * of part of the typed text. Resolves after the Enter.
 */
function typeAndSubmit(record: PtyRecord, payload: string): Promise<void> {
  record.proc?.write(payload);
  return new Promise((resolve) => {
    setTimeout(() => {
      try {
        record.proc?.write('\r');
      } catch {
        // The attach client went away; nothing to submit into.
      }
      resolve();
    }, SUBMIT_ENTER_DELAY_MS);
  });
}

/** Enable remote control for a PTY: send `/rc` and watch for the URL. */
export function sendRemoteControl(id: string): void {
  remoteControlService.startWatching(id);
  const record = ptys.get(id);
  if (record) void typeAndSubmit(record, '/rc');
}

/** Send data to a PTY. */
export function writePty(id: string, data: string): void {
  const record = ptys.get(id);
  if (!record) return;
  // A bare Escape (one byte — arrow keys and the like arrive as CSI
  // sequences, `\x1b[…`) or Ctrl+C on the agent pane is Claude Code's
  // interrupt. Claude Code fires no hook for it, so this keystroke is the
  // only instant signal that the turn is over. See
  // ActivityMonitor.setInterrupted().
  if (record.kind === 'agent' && record.taskId && (data === '\x1b' || data === '\x03')) {
    activityMonitor.setInterrupted(record.taskId, data === '\x03' ? 'ctrl-c' : 'escape');
  }
  record.proc?.write(data);
}

/** Resize a PTY. */
export function resizePty(id: string, cols: number, rows: number): void {
  const record = ptys.get(id);
  if (record) {
    record.mirror?.resize(cols, rows);
    try {
      record.proc.resize(cols, rows);
    } catch {
      // EBADF can happen during transitions
    }
  }
}

// Grace window for a signalled child to flush and exit before we force SIGKILL.
const GRACEFUL_KILL_TIMEOUT_MS = 3000;

type EndSignal = 'SIGHUP' | 'SIGTERM';

type KillableProc = {
  kill: (signal?: string) => void;
  onExit: (listener: (e: { exitCode: number; signal?: number }) => void) => {
    dispose: () => void;
  };
};

/**
 * The signal to send a node-pty process, or none. node-pty on Windows throws
 * "Signals not supported on windows." for any signal (synchronously when the
 * terminal is ready, uncaught in a deferred call otherwise) and closes the
 * ConPTY on a bare `kill()`, which ends the process tree; there is no
 * graceful step to escalate from.
 */
export function ptySignal(
  signal: EndSignal | 'SIGKILL',
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return platform === 'win32' ? undefined : signal;
}

/**
 * The signal that asks a PTY of `kind` to end. An interactive shell ignores
 * SIGTERM, so it takes the hangup a terminal sends when it closes (its jobs
 * get it too, as in Terminal.app). The rest keep SIGTERM: a service is
 * `$SHELL -lc` running a dev server that hooks SIGTERM to shut down (Vite,
 * `docker compose up`), and an agent's attach client detaches on it.
 */
function endSignal(kind: PtyKind): EndSignal {
  return kind === 'shell' ? 'SIGHUP' : 'SIGTERM';
}

/**
 * `signal`, then SIGKILL past the grace window; resolves once the process is
 * gone. Shells and services get the window for their exit hooks; an agent PTY
 * is only an attach client, so the session's transcript never depends on it.
 */
export function gracefulKillProc(
  proc: KillableProc,
  signal: EndSignal,
  timeoutMs = GRACEFUL_KILL_TIMEOUT_MS,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposable: { dispose: () => void } | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        disposable?.dispose();
      } catch {
        // listener already gone
      }
      resolve();
    };
    try {
      disposable = proc.onExit(() => finish());
    } catch {
      // proc doesn't expose onExit (already disposed) — rely on the timer/catch.
    }
    timer = setTimeout(() => {
      // Windows: the bare kill() below was already final (ptySignal), so the
      // timer only stops waiting on an exit event that may never come.
      if (platform !== 'win32') {
        try {
          proc.kill(ptySignal('SIGKILL', platform));
        } catch {
          // already dead
        }
      }
      finish();
    }, timeoutMs);
    try {
      proc.kill(ptySignal(signal, platform));
    } catch {
      // already dead — nothing to wait for
      finish();
    }
  });
}

/** Ask `record`'s process to end, by its kind (gracefulKillProc). */
function endPty(record: Pick<PtyRecord, 'proc' | 'kind'>): Promise<void> {
  return gracefulKillProc(record.proc, endSignal(record.kind));
}

/** Detach a record from all registries and persist its mirror (shared by the
 *  kill paths). The map delete makes the spawn-time onExit handler a no-op.
 *  Activity and context usage are keyed by task and describe the session,
 *  which outlives its attach client, so they stay for agent PTYs. */
function teardownRecord(id: string, record: PtyRecord): void {
  // Output that arrived before the kill still reaches the pane, ahead of any
  // exit notice; the delete below then drops what the dying client prints.
  record.output?.flush();
  ptys.delete(id);
  if (record.kind !== 'agent') {
    activityMonitor.unregister(id);
    contextUsageService.unregister(id);
  }
  remoteControlService.unregister(id);
  // Persist before killing — restart() relies on the snapshot for visual
  // context when it respawns into the same id.
  persistAndDisposeMirror(id, record);
}

/**
 * `notifyOwner`: send the owner the exit event the spawn-time handler would
 * have sent (teardown makes that handler a no-op), so an open agent pane shows
 * the Detached card instead of freezing. For kills the pane did not ask for
 * (session stop/restart, e.g. from the control API); the pane's own restart
 * unsubscribes from exit first, so it sees nothing. `reattach`: Dash starts
 * the session again right after, so the pane re-attaches instead.
 */
function killPtyInternal(
  id: string,
  opts: { notifyOwner?: boolean; reattach?: boolean } = {},
): Promise<void> {
  const record = ptys.get(id);
  if (!record) return Promise.resolve();
  if (opts.notifyOwner && record.owner) {
    sendTo(
      record.owner,
      `pty:exit:${id}`,
      opts.reattach ? { exitCode: 0, reattach: true } : { exitCode: 0 },
    );
  }
  teardownRecord(id, record);
  return endPty(record);
}

/**
 * Kill a PTY gracefully, fire-and-forget (a respawn into the id uses
 * killPtyAwait). A start in flight for the id spawns nothing, in both.
 */
export function killPty(id: string): void {
  startIntents.supersede(id);
  void killPtyInternal(id);
}

/** Kill a PTY and resolve once it exited, so a respawn into the id never races it. */
export function killPtyAwait(id: string): Promise<void> {
  startIntents.supersede(id);
  return killPtyInternal(id);
}

/**
 * Kill all PTYs on quit, in parallel (about one grace window). Task sessions run
 * on unless `stopSessionsOnQuit`, which `claude stop`s each first (best effort).
 */
export async function killAll(): Promise<void> {
  // A start still dispatching: with stopSessionsOnQuit, its job is undone if
  // it lands before Dash exits; without, it is recorded (sessions outlive Dash).
  quitting = true;
  const pending: Promise<void>[] = [];
  for (const [id, record] of ptys) {
    persistAndDisposeMirror(id, record);
    pending.push(endPty(record));
  }
  ptys.clear();
  // Bulk cleanup — don't rely on onExit during shutdown
  activityMonitor.stop();
  if (stopSessionsOnQuit) {
    try {
      for (const task of DatabaseService.getTasksWithSessions()) {
        if (task.jobId && !task.shelved) {
          pending.push(
            supervisorService.stop(task.jobId).then(
              () => {
                DatabaseService.markTaskSessionStopped(task.id);
                TelemetryService.capture('session_slept', { reason: 'quit' });
              },
              (err) => console.warn(`[ptyManager] stop on quit failed for ${task.name}:`, err),
            ),
          );
        }
      }
    } catch (err) {
      console.warn('[ptyManager] stop-on-quit lookup failed:', err);
    }
  }
  await Promise.all(pending);
}

/** Kill the PTYs a WebContents owns (window close), gracefully and fire-and-forget. */
export function killByOwner(owner: WebContents): void {
  killOwned(owner, () => true);
}

/**
 * Pages each WebContents has dropped (reload, crash). A reload keeps the
 * WebContents, so the owner alone can't tell the old page from the new one.
 */
const droppedPages = new WeakMap<WebContents, number>();

function pageOf(owner: WebContents | undefined): number {
  return owner ? (droppedPages.get(owner) ?? 0) : 0;
}

/**
 * A start that awaited across a page drop must not spawn: nothing on the new
 * page would ever own or kill the client.
 */
function assertSamePage(owner: WebContents | undefined, page: number): void {
  if (owner && pageOf(owner) !== page) {
    throw new Error('The page that started this terminal has reloaded');
  }
}

/**
 * Whether a PTY outlives the page that started it. Shells and services do:
 * main keeps their mirror and the next page re-adopts them by id (startPty,
 * startCommandPty). An agent PTY is an attach client (or the trust prompt)
 * that the next page never re-adopts, since startDirectPty always spawns
 * afresh, so it would run until quit.
 */
export function outlivesPage(kind: PtyKind): boolean {
  return kind !== 'agent';
}

/**
 * The owner's page is gone (reload, crash): kill the PTYs no later page can
 * re-adopt. Killing an attach client only detaches it; the session runs on
 * under the supervisor, mid-turn or not. No exit event: the page that would
 * show it is gone.
 */
export function releasePageClients(owner: WebContents): void {
  droppedPages.set(owner, pageOf(owner) + 1);
  killOwned(owner, (record) => !outlivesPage(record.kind));
}

function killOwned(owner: WebContents, which: (record: PtyRecord) => boolean): void {
  for (const [id, record] of ptys) {
    if (record.owner === owner && which(record)) {
      teardownRecord(id, record);
      void endPty(record);
    }
  }
}

/** The PTY ids attached to `taskId`, optionally by kind / featureId (never by id prefix). */
export function listForTask(
  taskId: string,
  opts?: { kinds?: PtyKind[]; featureId?: string },
): string[] {
  const result: string[] = [];
  for (const [id, rec] of ptys) {
    if (rec.taskId !== taskId) continue;
    if (opts?.kinds && !opts.kinds.includes(rec.kind)) continue;
    if (opts?.featureId && rec.featureId !== opts.featureId) continue;
    result.push(id);
  }
  return result;
}

/** Spawn a service's command in a PTY for its drawer tab. */
export async function startCommandPty(options: {
  id: string;
  command: string;
  /** A string is the raw Windows command line, which node-pty passes on unquoted. */
  args: string[] | string;
  cwd: string;
  cols: number;
  rows: number;
  env?: Record<string, string>;
  owner: WebContents | null;
  taskId: string;
  featureId: string;
  /** Only when the process exits on its own: killPty removes the record first. */
  onExit?: (info: PtyExit) => void;
}): Promise<{ reattached: boolean }> {
  const existing = ptys.get(options.id);
  if (existing) {
    existing.output?.flush();
    existing.owner = options.owner;
    return { reattached: true };
  }

  const pty = getPty();
  const proc = pty.spawn(options.command, options.args, {
    name: 'xterm-256color',
    cols: options.cols,
    rows: options.rows,
    cwd: options.cwd,
    env: { ...stripHostTerminalEnv(process.env), ...(options.env ?? {}) } as Record<string, string>,
  });

  const record: PtyRecord = {
    proc,
    cwd: options.cwd,
    isDirectSpawn: false,
    owner: options.owner,
    kind: 'service',
    taskId: options.taskId,
    featureId: options.featureId,
    jobId: null,
    mirror: new TerminalMirror(options.cols, options.rows),
    output: null,
  };

  trackPty(options.id, record, options.onExit);
  return { reattached: false };
}

// Test-only hooks, in no index: the Map is module-private. Each is @internal,
// so knip's production run doesn't report it.

/** @internal */
export function __testReset(): void {
  for (const record of ptys.values()) {
    record.mirror?.dispose();
    record.mirror = null;
  }
  ptys.clear();
  untrustedRoots.clear();
  freshStarts.clear();
  pendingInitialPrompts.clear();
  sessionOps.reset();
  quitting = false;
  lastIsDark = true;
}

/** @internal Swap node-pty for a fake (`require` is not reached by vi.mock). */
export function __setPtyModuleForTest(mod: unknown): void {
  ptyModule = mod as typeof import('node-pty') | null;
  ptyLoadError = null;
}

/** @internal */
export function __registerForTest(
  id: string,
  rec: { kind: PtyKind; taskId: string | null; featureId: string | null },
): void {
  ptys.set(id, {
    proc: null as unknown as IPty, // a record that never runs
    cwd: '/tmp',
    isDirectSpawn: rec.kind === 'agent',
    owner: null,
    kind: rec.kind,
    taskId: rec.taskId,
    featureId: rec.featureId,
    jobId: null,
    mirror: null,
    output: null,
  });
}
