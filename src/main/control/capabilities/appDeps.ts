import * as fs from 'fs';
import { DatabaseService, FolderOccupiedError } from '@main/db';
import {
  TaskService,
  taskEvents,
  taskNoticeBoard,
  focusTaskInWindow,
  openPrInWindow,
  showInWindow,
} from '@main/services/tasks';
import {
  activityMonitor,
  activityEvents,
  supervisorService,
  getUntrustedRoot,
  recheckWorkspaceTrust,
  restartAndStartTaskSession,
  startTaskSession,
  TerminalMirror,
  getServiceRunner,
  dropTaskInbox,
  getTaskInbox,
  postToInbox,
  InboxWriteError,
  taskMessageLog,
} from '@main/services/session';
import {
  contextUsageService,
  messageAddress,
  readLiveSessions,
  sessionTranscriptPath,
  listAgents,
  writeHookSettings,
} from '@main/services/claude';
import { worktreeService } from '@main/services/worktree';
import {
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  writeLocalTaskDefaults,
  writeWorkspaceConfig,
  broadcastProjectsChanged,
} from '@main/services/projects';
import { LOCAL_CONFIG_EXCLUDE_ENTRY, GitService, mainCheckout } from '@main/services/git';
import { TelemetryService } from '@main/services/telemetry';
import { outsideRoots, resolveEditorPath } from '@main/services/editor';
// The session access port's types: control/taskAccess and control/index.ts implement it.
export type { SessionAccess, SessionAccessPort } from '@main/services/session';
import { WorkspacePortsRuntime, portLivenessService } from '@main/services/ports';
import { ControlError } from '../registry';
import { IpcError } from '@main/utils/errors';
import type { CliDeps } from '../cli';
import type { RegistryHooks } from '../registry';
import type { ScopeLookups } from '../scope';
import type { ProjectCapabilityDeps } from './projects';
import type { ServiceCapabilityDeps } from './services';
import type { TaskCapabilityDeps } from './tasks';
import type { ReviewCapabilityDeps } from './review';
import type { ShowCapabilityDeps } from './show';
import {
  SummaryConflictError,
  taskReviews,
  prContextFor,
  prProviderForProject,
  appDefaultReviewPr,
  loadPrReview,
} from '@main/services/review';
import { GithubService, AzureDevOpsService, ConnectionConfigService } from '@main/services/forge';
import { linkedAdoWorkItem, linkedGithubIssue } from '@shared/taskContext';
import { broadcast } from '@main/utils/broadcast';
import type { HeldTaskNotice, IpcErrorCode } from '@shared/types';

/** Kept apart from the capability modules so their tests run on fakes without electron. */

/**
 * The HTTP status each app error answers with on the JSON API (/v1/call;
 * dashctl's answer folds every refusal into 422). A Record, so a new code fails
 * the type-check until it has one. There 401 and 403 mean the caller's own
 * token was refused, so Dash's sign-in to a forge failing reads as the
 * upstream's refusal (502).
 */
const IPC_ERROR_STATUS: Record<IpcErrorCode, number> = {
  VALIDATION: 400,
  IS_DIRECTORY: 400,
  NOT_FOUND: 404,
  // The state the call needs isn't the one it found: the caller can act on it.
  CONFLICT: 409,
  ENV_UNREADABLE: 409,
  UNTRUSTED_WORKSPACE: 409,
  UNTRUSTED_ADD_DIR: 409,
  CANCELLED: 409,
  UNAUTHORIZED: 502,
  GH_SIGNED_OUT: 502,
  AZ_SIGNED_OUT: 502,
  REMOTE: 502,
  // A tool or server Dash needs is missing, too old or held for now.
  UNSUPPORTED_CLI: 503,
  UNAVAILABLE: 503,
  GH_MISSING: 503,
  AZ_MISSING: 503,
  BUSY: 503,
  UNKNOWN: 500,
};

function taskDefaults(projectPath: string) {
  try {
    return loadWorkspaceConfig(projectPath)?.taskDefaults;
  } catch (err) {
    console.warn('[control] could not read the project task defaults:', err);
    return undefined;
  }
}

/** The registry's scope lookups (the real DB) and its hooks; control/index.ts adds the access switch. */
export function registryDeps(): {
  lookups: Omit<ScopeLookups, 'isOrchestratorAllowed'>;
  hooks: RegistryHooks;
} {
  return {
    lookups: {
      getProjects: () => DatabaseService.getProjects(),
      getTask: (id) => DatabaseService.getTask(id),
    },
    hooks: {
      // Which commands get used, by whom: once per command and caller kind a day.
      onCall: (name, callerKind) =>
        TelemetryService.captureDaily(`dashctl:${name}:${callerKind}`, 'dashctl_called', {
          command: name,
          source: callerKind,
        }),
      // The folder rule's refusal is the caller's conflict, not Dash's failure.
      errorStatus: (err) => {
        if (err instanceof FolderOccupiedError) return 409;
        if (err instanceof IpcError) return IPC_ERROR_STATUS[err.code];
        return undefined;
      },
    },
  };
}

/** What `dashctl` needs to resolve `--project` to a worktree's project. */
export function cliDeps(): CliDeps {
  return { mainCheckout };
}

export function projectDeps(): ProjectCapabilityDeps {
  return {
    getProjects: () => DatabaseService.getProjects(),
    taskDefaults,
    sessionConfig: (projectPath) => {
      try {
        return loadWorkspaceConfig(projectPath)?.session;
      } catch {
        return undefined;
      }
    },
    configure: async (projectPath, patch) => {
      if (patch.appendSystemPrompt !== undefined) {
        // As Project settings saves config.json: its own keys kept, session replaced.
        const shared = loadSharedWorkspaceConfig(projectPath) ?? {};
        const text = patch.appendSystemPrompt.trim();
        writeWorkspaceConfig(projectPath, {
          taskDefaults: shared.taskDefaults,
          session: text ? { ...shared.session, appendSystemPrompt: text } : undefined,
        });
      }
      if (patch.extraArgs !== undefined || patch.addDirs !== undefined) {
        const own = loadLocalTaskDefaults(projectPath);
        writeLocalTaskDefaults(projectPath, {
          extraArgs: patch.extraArgs ?? own.extraArgs,
          addDirs: patch.addDirs ?? own.addDirs,
        });
        await GitService.ensureExcluded(projectPath, LOCAL_CONFIG_EXCLUDE_ENTRY).catch(() => {});
      }
    },
    detectGit: (folderPath) => GitService.detectRepo(folderPath),
    mainCheckout,
    addProject: (input) => {
      // As db:saveProject saves a new one; the renderer reloads on the broadcast.
      const project = DatabaseService.saveProject(input);
      TelemetryService.capture('project_added', { source: 'api' });
      broadcastProjectsChanged();
      return project;
    },
  };
}

export function taskDeps(): TaskCapabilityDeps {
  return {
    getProjects: () => DatabaseService.getProjects(),
    getTask: (id) => DatabaseService.getTask(id),
    getTasks: (projectId) => DatabaseService.getTasks(projectId),
    getActivity: () => activityMonitor.getAll(),
    getActivityTiming: () => activityMonitor.getTiming(),
    getStatusLine: () => contextUsageService.getAllStatusLine(),
    getUntrustedRoot,
    getLiveSessions: () => readLiveSessions(),
    messageAddress,
    createMirror: (cols, rows) => new TerminalMirror(cols, rows),
    messages: taskMessageLog,
    notices: taskNoticeBoard,
    onActivityChange: (listener) => {
      activityEvents.on('change', listener);
      return () => activityEvents.off('change', listener);
    },
    onTasksChange: (listener) => {
      taskEvents.on('tasks-changed', listener);
      return () => taskEvents.off('tasks-changed', listener);
    },
    taskDefaults,
    resolveBaseRef: (projectPath) => worktreeService.resolveBaseRef(projectPath),
    currentBranch: (projectPath) => GitService.getBranch(projectPath),
    branchExists: (projectPath, branch) => GitService.branchExists(projectPath, branch),
    recheckTrust: recheckWorkspaceTrust,
    createTask: (input, opts) => TaskService.create(input, opts),
    archiveTask: (id) => TaskService.archive(id),
    restoreTask: (id) => TaskService.restore(id),
    deleteTask: (id, opts) => TaskService.delete(id, opts),
    setLaunchOptions: (id, patch) => {
      DatabaseService.setTaskLaunchOptions(id, patch);
      const task = DatabaseService.getTask(id)!;
      taskEvents.emitChanged(task.projectId);
      return task;
    },
    setProtected: (id, value) => {
      DatabaseService.setTaskProtected(id, value);
      const task = DatabaseService.getTask(id)!;
      taskEvents.emitChanged(task.projectId);
      return task;
    },
    listAgents,
    restartSession: restartAndStartTaskSession,
    startSession: (id) => startTaskSession(id),
    readLogs: (jobId) => supervisorService.logs(jobId),
    openTask: (task) => {
      // Reload the project's list first, so a task nobody opened yet is there.
      taskEvents.emitChanged(task.projectId);
      if (!focusTaskInWindow({ taskId: task.id, projectId: task.projectId })) {
        throw new ControlError(409, 'Dash has no window open');
      }
    },
    getGithubIssue: async (projectPath, issueNumber) => {
      try {
        return linkedGithubIssue(await GithubService.getIssue(projectPath, issueNumber));
      } catch (err) {
        // gh's own reason, not execFile's "Command failed: gh …".
        const stderr = (err as { stderr?: unknown }).stderr;
        throw new Error(typeof stderr === 'string' && stderr.trim() ? stderr.trim() : String(err));
      }
    },
    getAdoWorkItem: async (projectId, id) => {
      const remote = DatabaseService.getProjects().find((p) => p.id === projectId)?.gitRemote;
      const access = ConnectionConfigService.getAdoAccess(projectId, remote ?? null);
      if (!access) return null;
      return linkedAdoWorkItem(await AzureDevOpsService.getWorkItem(access, id));
    },
    linkItems: async (taskId, items) => {
      const task = TaskService.linkItems(taskId, items);
      // The context is baked into the SessionStart hooks: rewrite them now, so the
      // running session's next /clear or /compact re-injects it.
      writeHookSettings(task.path, task.id);
      return task;
    },
    getInbox: getTaskInbox,
    dropInbox: dropTaskInbox,
    postToInbox: (inbox, text) => postToInbox(inbox, text),
    isUndelivered: (err) => err instanceof InboxWriteError && err.delivered === 'no',
    transcriptPathFor: sessionTranscriptPath,
    readTranscript: (file) => fs.promises.readFile(file, 'utf8').catch(() => null),
    showHeldNotice: (task, notice) =>
      broadcast('tasks:noticeHeld', {
        taskId: task.id,
        projectId: task.projectId,
        taskName: task.name,
        text: notice.text,
      } satisfies HeldTaskNotice),
  };
}

/** How long one `services list` keeps the task's ports probed (each call renews it). */
const LIVENESS_LEASE_MS = 60_000;

export function serviceDeps(): ServiceCapabilityDeps {
  return {
    getTask: (id) => DatabaseService.getTask(id),
    getPorts: (taskId) => WorkspacePortsRuntime.getPortsForTask(taskId),
    watchLiveness: (taskId, hostPorts) =>
      portLivenessService.leaseTask(taskId, hostPorts, LIVENESS_LEASE_MS),
    getLiveness: (taskId) => portLivenessService.getStates(taskId),
    // The same runner the drawer uses, so a service started here shows there.
    runner: getServiceRunner(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

export function reviewDeps(): ReviewCapabilityDeps {
  return {
    providerFor: prProviderForProject,
    getTask: (id) => DatabaseService.getTask(id),
    prHead: async (task, number) => {
      const { adapter, ctx } = prContextFor(task.projectId, task.path);
      return adapter.head(ctx, number);
    },
    replyThread: async (task, number, ref) => {
      const { adapter, ctx } = prContextFor(task.projectId, task.path);
      return adapter.replyThread(ctx, number, ref);
    },
    openPr: (task, pr) => {
      if (!openPrInWindow({ taskId: task.id, projectId: task.projectId, pr })) {
        throw new ControlError(409, 'Dash has no window open');
      }
    },
    // Read per call, so a database that failed to open fails the call, not the API's start.
    get reviews() {
      return taskReviews();
    },
    isSummaryConflict: (err): err is SummaryConflictError => err instanceof SummaryConflictError,
    defaultPr: appDefaultReviewPr,
    async loadReview(task, pr) {
      const { provider, adapter, ctx } = prContextFor(task.projectId, task.path);
      if (provider !== pr.provider) {
        throw new ControlError(400, `this project's PRs are on ${provider}`);
      }
      return loadPrReview(adapter, ctx, pr.number);
    },
  };
}

export function showDeps(): ShowCapabilityDeps {
  return {
    getTask: (id) => DatabaseService.getTask(id),
    outsideRoots,
    resolveEditorPath,
    show: showInWindow,
  };
}
