import * as fs from 'fs';
import { databaseService, FolderOccupiedError } from '@main/db';
import {
  archiveTask,
  createTask,
  deleteTask,
  focusTaskInWindow,
  linkTaskItems,
  openPrInWindow,
  restoreTask,
  showInWindow,
  taskEvents,
  taskNoticeBoard,
  updateTask,
} from '@main/services/tasks';
import {
  activityMonitor,
  activityEvents,
  supervisorService,
  taskSessionService,
  TerminalMirror,
  getServiceRunner,
  remoteControlService,
  dropTaskInbox,
  getTaskInbox,
  postToInbox,
  InboxWriteError,
  taskMessageLog,
} from '@main/services/session';
import {
  contextUsageService,
  messageAddress,
  homeOfProject,
  jobOf,
  liveSessions,
  sessionTranscriptPath,
  listAgents,
} from '@main/services/claude';
import { worktreeService } from '@main/services/worktree';
import { systemHealthService } from '@main/services/health';
import {
  loadLocalConfig,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalConfig,
  writeWorkspaceConfig,
  broadcastProjectChanged,
  projectDefaultBranch,
} from '@main/services/projects';
import { branchExists, detectRepo, getCurrentBranch, mainCheckout } from '@main/services/git';
import { registerNames, telemetryService } from '@main/services/telemetry';
import { outsideRoots, resolveEditorPath } from '@main/services/editor';
// The session access port's types: control/taskAccess and control/index.ts implement it.
export type { SessionAccess, TaskSessionPorts } from '@main/services/session';
import { getTaskPorts, portLivenessService } from '@main/services/ports';
import { ControlError } from '../registry';
import { CommandError, IpcError } from '@main/utils/errors';
import type { CliDeps } from '../cli';
import type { RegistryHooks } from '../registry';
import type { ScopeLookups } from '../scope';
import type { ProjectCapabilityDeps } from './projects';
import type { ServiceCapabilityDeps } from './services';
import type { TaskCapabilityDeps } from './tasks';
import type { ReviewCapabilityDeps } from './review';
import type { ShowCapabilityDeps } from './show';
import type { SystemCapabilityDeps } from './system';
import {
  SummaryConflictError,
  taskReviews,
  prContextFor,
  prProviderForProject,
  appDefaultReviewPr,
  appLinkedPrs,
  appLinkPr,
  appPrNumbered,
  appUnlinkPr,
  loadPrReview,
} from '@main/services/review';
import {
  forgeAccessFor,
  getGithubCliStatus,
  githubCliFailure,
  readGithubCheckoutRepoUrl,
  getLinkedAdoWorkItem,
  getLinkedGithubIssue,
  readLinkedItems,
} from '@main/services/forge';
import { broadcast } from '@main/utils/broadcast';
import { caught, caughtAs } from '@shared/caught';
import type { HeldTaskNotice } from '@shared/types';
import type { IpcErrorCode } from '@shared/ipcResponse';
import { githubCliHost } from '@shared/urls';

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
  SUPERSEDED: 409,
  PROMPT_OPEN: 409,
  STALE: 409,
  NOT_TAKEN: 409,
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
    caught('control.taskDefaults', err, "the project's task defaults were not read");
    return undefined;
  }
}

/** The registry's scope lookups (the real DB) and its hooks; control/index.ts adds the Settings switches. */
export function registryDeps(): {
  lookups: Omit<ScopeLookups, 'isOrchestratorAllowed' | 'isOrchestratorEnabled'>;
  hooks: RegistryHooks;
} {
  return {
    lookups: {
      getListedProjects: () => databaseService.getListedProjects(),
      getTask: (id) => databaseService.getTask(id),
    },
    hooks: {
      onRegister: (name) => registerNames('command', [name]),
      onCall: (command, source) => telemetryService.capture('dashctl_called', { command, source }),
      onFailure: (command, status, source) =>
        telemetryService.capture('dashctl_failed', { command, status, source }),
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
    getListedProjects: () => databaseService.getListedProjects(),
    getProject: (id) => databaseService.getProject(id),
    taskDefaults,
    defaultBaseRef: async (projectPath) => (await projectDefaultBranch(projectPath))?.ref ?? null,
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
        const own = loadLocalConfig(projectPath).taskDefaults;
        await saveLocalConfig(projectPath, {
          taskDefaults: {
            extraArgs: patch.extraArgs ?? own?.extraArgs,
            addDirs: patch.addDirs ?? own?.addDirs,
          },
        });
      }
      if (patch.autoCompactWindow !== undefined) {
        await saveLocalConfig(projectPath, {
          session: { autoCompactWindow: patch.autoCompactWindow ?? undefined },
        });
      }
    },
    detectGit: (folderPath) => detectRepo(folderPath),
    mainCheckout,
    addProject: (input) => {
      // As project:save saves a new one; the renderer reloads on the broadcast.
      const project = databaseService.saveProject(input);
      telemetryService.capture('project_added', { source: 'api' });
      broadcastProjectChanged(project.id);
      return project;
    },
  };
}

export function taskDeps(): TaskCapabilityDeps {
  return {
    getListedProjects: () => databaseService.getListedProjects(),
    getProject: (id) => databaseService.getProject(id),
    getTask: (id) => databaseService.getTask(id),
    getTasks: (projectId) => databaseService.getTasks(projectId),
    getActivity: () => activityMonitor.getAll(),
    isTurnRunning: (taskId) => activityMonitor.isTurnRunning(taskId),
    getActivityTiming: () => activityMonitor.getTiming(),
    getStatusLine: () => contextUsageService.getAllStatusLine(),
    getUntrustedRoot: (taskId) => taskSessionService.untrustedRoot(taskId),
    getRemoteControl: (taskId) => remoteControlService.statusOf(taskId),
    getLiveSessions: liveSessions,
    messageAddress,
    createMirror: (cols, rows) => new TerminalMirror(cols, rows),
    messages: taskMessageLog,
    notices: taskNoticeBoard,
    onActivityChange: (listener) => {
      activityEvents.on('change', listener);
      return () => activityEvents.off('change', listener);
    },
    onTasksChange: (listener) => {
      taskEvents.on('task-changed', listener);
      return () => taskEvents.off('task-changed', listener);
    },
    taskDefaults,
    resolveBaseRef: (projectPath) => worktreeService.resolveBaseRef(projectPath),
    currentBranch: (projectPath) => getCurrentBranch(projectPath),
    branchExists: (projectPath, branch) => branchExists(projectPath, branch),
    recheckTrust: (taskId) => taskSessionService.recheckTrust(taskId),
    createTask: (input, opts) => createTask(input, opts),
    archiveTask: async (id) => (await archiveTask(id)).ended,
    restoreTask: (id) => restoreTask(id),
    deleteTask: (id, opts) => deleteTask(id, opts),
    updateTask: (id, patch) => updateTask(id, patch),
    listAgents: (project, pluginDirs) =>
      listAgents(homeOfProject(project.id), project.path, pluginDirs),
    restartSession: (taskId, opts) => taskSessionService.restartAndStart(taskId, opts),
    assertTakesPrompt: (taskId, prompt) => taskSessionService.assertTakesPrompt(taskId, prompt),
    relaunchSession: (taskId, change) => taskSessionService.relaunch(taskId, change),
    startSession: (id) => taskSessionService.start(id),
    dropPendingPrompt: (id) => taskSessionService.dropPendingPrompt(id),
    readLogs: (task) => supervisorService.logs(jobOf(task)!),
    openTask: (task) => {
      // Reload the project's list first, so a task nobody opened yet is there.
      taskEvents.emitChanged(task.projectId);
      if (!focusTaskInWindow({ taskId: task.id, projectId: task.projectId })) {
        throw new ControlError(409, 'Dash has no window open');
      }
    },
    getGithubIssue: async (projectPath, issueNumber) => {
      try {
        return await getLinkedGithubIssue(projectPath, issueNumber);
      } catch (err) {
        // gh's own reason, not execFile's "Command failed: gh …".
        const stderr = (err as { stderr?: unknown }).stderr;
        throw typeof stderr === 'string' && stderr.trim() ? new CommandError(stderr.trim()) : err;
      }
    },
    getAdoWorkItem: async (projectId, id) => {
      const project = databaseService.getProject(projectId);
      const forge = project ? forgeAccessFor(project) : null;
      return forge?.provider === 'ado' ? getLinkedAdoWorkItem(forge.access, id) : null;
    },
    readLinkedItems: async (projectId, items) => {
      const project = databaseService.getProject(projectId);
      if (!project) throw new ControlError(404, 'project not found');
      return readLinkedItems(project, items);
    },
    linkItems: async (taskId, items) => linkTaskItems(taskId, items),
    getPr: appPrNumbered,
    ghRepoUrl: (cwd, remote) =>
      readGithubCheckoutRepoUrl(cwd).catch(async (err: unknown) => {
        throw await githubCliFailure(err, () => getGithubCliStatus(githubCliHost(remote)));
      }),
    systemRead: () => systemHealthService.read(),
    linkedPrs: appLinkedPrs,
    linkPr: appLinkPr,
    unlinkPr: appUnlinkPr,
    getInbox: getTaskInbox,
    dropInbox: dropTaskInbox,
    postToInbox: (inbox, text) => postToInbox(inbox, text),
    isUndelivered: (err) => err instanceof InboxWriteError && err.delivered === 'no',
    transcriptPathFor: sessionTranscriptPath,
    readTranscript: (file) =>
      fs.promises.readFile(file, 'utf8').catch(caughtAs('control.readTranscript', null)),
    showHeldNotice: (task, notice) =>
      broadcast('task:noticeHeld', {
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
    getTask: (id) => databaseService.getTask(id),
    getPorts: getTaskPorts,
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
    getTask: (id) => databaseService.getTask(id),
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
    getTask: (id) => databaseService.getTask(id),
    outsideRoots,
    resolveEditorPath,
    show: showInWindow,
  };
}

export function systemDeps(): SystemCapabilityDeps {
  return {
    read: () => systemHealthService.read(),
    watch: (watcher) => systemHealthService.watch(watcher),
    getTask: (id) => databaseService.getTask(id),
  };
}
