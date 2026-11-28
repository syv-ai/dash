import type {
  CreateTaskInput,
  CreateTaskResult,
  CreateTaskRunOptions,
  DeleteTaskOptions,
  LinkedAdoWorkItem,
  LinkedGithubIssue,
  LinkedItem,
  Task,
} from '@shared/types';
import { buildTaskContext, relinkTaskContext } from '@shared/taskContext';
import { DatabaseService } from './DatabaseService';
import { worktreeService } from '@main/services/worktree';
import { GitService } from '@main/services/git';
import { GithubService } from '@main/services/forge';
import { AzureDevOpsService } from '@main/services/forge';
import { ConnectionConfigService } from '@main/services/forge';
import { TelemetryService } from '@main/services/telemetry';
import { WorkspacePortsRuntime } from '@main/services/ports';
import { loadWorkspaceConfig } from '@main/services/projects';
import type { WorkspaceTaskDefaults } from '@shared/workspaceConfig';
import { normalizeAddDirs } from '@shared/addDirs';
import { launchOptionsProblem } from '@shared/launchOptions';
import {
  ensureWatching as ensurePortsConfigWatch,
  stop as stopPortsConfigWatch,
} from '@main/services/ports';
import {
  setInitialPrompt,
  discardInitialPrompt,
  startTaskSession,
  stopTaskSession,
  removeTaskSession,
  listForTask,
  killPtyAwait,
} from '@main/services/session';
import { portLivenessService } from '@main/services/ports';
import { removeShellHistory } from '@main/services/session';
import { getTuiHost } from '@main/wizard/hostInstance';
import { taskEvents } from './taskEvents';
import { FolderOccupiedError } from '@main/services/worktree';
import { removeTaskSettings } from '@main/services/session';
import { forgetTask as forgetTaskInbox } from '@main/services/session';
import { languageServers } from '../lsp/languageServers';
import { forgetTaskNotices } from './taskNotices';

/** The line an API-created task's first message starts with. */
export const UNATTENDED_INSTRUCTION =
  "You were started by an orchestrator and may be running unattended. Don't use AskUserQuestion; state your assumptions and continue. Messages may reach you from an orchestrator through Dash, headed [Message from … via Dash …]: your last message of the turn one starts is read as your reply, so answer there; no need to SendMessage.";

/** End a task's shell and service terminals and its language servers (not its agent pane). */
async function stopTaskProcesses(taskId: string, why: string): Promise<void> {
  const task = DatabaseService.getTask(taskId);
  await Promise.all([
    ...listForTask(taskId, { kinds: ['shell', 'service'] }).map((ptyId) =>
      killPtyAwait(ptyId).catch((err) =>
        console.warn(`[TaskService] ${why}: could not kill ${ptyId}:`, err),
      ),
    ),
    task ? languageServers.disposeWorktree(task.path) : undefined,
  ]);
}

/**
 * Task lifecycle: create, archive, restore, delete. The task dialog (through
 * `task:*` IPC) and the control API both come here, so the side effects
 * (worktree, ports, first prompt, branch comments, telemetry,
 * the `tasks-changed` event) happen the same way whoever asked.
 */
export class TaskService {
  static async create(
    input: CreateTaskInput,
    opts: CreateTaskRunOptions,
  ): Promise<CreateTaskResult> {
    const project = DatabaseService.getProjects().find((p) => p.id === input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const { name, linkedItems, contextPrompt } = input;
    const projectDefaults = readTaskDefaults(project.path);
    const extraArgs = input.extraArgs ?? projectDefaults?.extraArgs;
    const addDirs = normalizeAddDirs(input.addDirs ?? projectDefaults?.addDirs);
    const problem = launchOptionsProblem({ extraArgs: extraArgs ?? null, addDirs, env: input.env });
    if (problem) throw new Error(problem);

    // saveTask enforces the folder rule (folderSharing); check it before the
    // checkout too, or a refused task would still switch the occupant's
    // branch. A plain folder's tasks share it.
    if (input.kind === 'in-place-checkout' || input.kind === 'in-place-no-git') {
      const branch = input.kind === 'in-place-checkout' ? input.branch : '';
      const occupant = DatabaseService.findFolderOccupant(project.id, project.path, branch);
      if (occupant) {
        throw new FolderOccupiedError(
          `Cannot run "${name}" in ${project.path}: active task "${occupant.name}" already uses this folder. Archive it first.`,
        );
      }
    }

    const ghItems =
      linkedItems?.filter((i): i is LinkedGithubIssue => i.provider === 'github') ?? [];
    const adoItems = linkedItems?.filter((i): i is LinkedAdoWorkItem => i.provider === 'ado') ?? [];
    const ghIssueNumbers = ghItems.map((i) => i.id);
    const linkedIssueNumbers = ghIssueNumbers.length > 0 ? ghIssueNumbers : undefined;

    let worktreeInfo: { branch: string; path: string } | null = null;
    switch (input.kind) {
      case 'worktree-new-branch': {
        worktreeInfo = await worktreeService.createWorktree(project.path, name, {
          baseRef: input.baseRef,
          projectId: project.id,
          linkedIssueNumbers,
          pushRemote: input.pushRemote,
        });
        TelemetryService.capture('worktree_created');
        break;
      }
      case 'worktree-existing': {
        // Fast-forward the local branch to remote first, when requested, so the
        // worktree is cut from the up-to-date tip. Done before creation so a
        // diverged branch aborts without leaving a half-built worktree.
        if (input.updateFromRemote) {
          await GitService.updateBranchToRemote(project.path, input.branch);
        }
        worktreeInfo = await worktreeService.createWorktreeFromExistingBranch(
          project.path,
          name,
          input.branch,
          { projectId: project.id },
        );
        TelemetryService.capture('worktree_created_existing_branch');
        break;
      }
      case 'in-place-checkout': {
        // Fast-forward to remote before switching, when requested, so a diverged
        // branch aborts before we touch the working tree.
        if (input.updateFromRemote) {
          await GitService.updateBranchToRemote(project.path, input.branch);
        }
        await GitService.checkoutBranch(project.path, input.branch);
        break;
      }
      case 'in-place-no-git':
        break;
    }

    const useWorktree = input.kind === 'worktree-new-branch' || input.kind === 'worktree-existing';
    const fallbackBranch =
      input.kind === 'worktree-existing' || input.kind === 'in-place-checkout'
        ? input.branch
        : input.kind === 'worktree-new-branch'
          ? input.baseRef
          : // A plain folder has no branch.
            '';
    const branch = worktreeInfo?.branch ?? fallbackBranch;

    const task = DatabaseService.saveTask({
      projectId: project.id,
      name,
      branch,
      path: worktreeInfo?.path ?? project.path,
      useWorktree,
      permissionMode: input.permissionMode,
      model: input.model,
      // Only Dash-created branches should be auto-deleted on task removal.
      branchCreatedByDash: input.kind === 'worktree-new-branch' && !!worktreeInfo,
      linkedItems: linkedItems ?? null,
      contextPrompt: contextPrompt ?? null,
      dashAccess: input.dashAccess ?? projectDefaults?.dashAccess ?? false,
      extraArgs: extraArgs?.trim() || null,
      addDirs,
      effort: input.effort ?? null,
      agent: input.agent?.trim() || null,
      env: input.env,
      denyInsteadOfPrompting: input.denyInsteadOfPrompting ?? false,
      protected: input.protected ?? false,
      parentTaskId: input.parentTaskId ?? null,
    });

    // Allocate per-task ports the first time the row is saved. setupTask
    // persists to SQLite (the only source of truth for what ports are taken);
    // the later agent spawn reads the env from there. Skipped for in-place
    // tasks: they share the project dir.
    if (task.useWorktree) {
      try {
        WorkspacePortsRuntime.setupTask({ taskId: task.id, worktreePath: task.path });
        // Arm the watcher even if .dash/ doesn't exist yet — ensureWatching
        // keeps the entry and retries the fs.watch on every subsequent call,
        // so it auto-attaches as soon as the agent creates .dash/. The watcher
        // lives until the task is deleted.
        ensurePortsConfigWatch(task.id, task.path);
      } catch (err) {
        console.error('[TaskService] setupTask ports allocation failed:', err);
      }
    }

    TelemetryService.capture('task_created', { kind: input.kind, source: opts.source });
    taskEvents.emitCreated(task.id);

    // Combine the context prompt (project default or per-task) with any
    // linked-issue context into one prompt.
    const context = buildTaskContext(contextPrompt, linkedItems);
    const prompt = [context, input.initialPrompt?.trim()].filter(Boolean).join('\n\n');
    // An API-created task may have no person watching it.
    const firstMessage =
      prompt && opts.source === 'api' ? `${UNATTENDED_INSTRUCTION}\n\n${prompt}` : prompt;
    if (firstMessage) {
      // Submitted as the first message of the first dispatch, so the agent acts
      // on it instead of only receiving silent SessionStart context.
      setInitialPrompt(task.id, firstMessage);
    }
    if (context) {
      // The context (not the one-shot instruction) is also persisted so the
      // SessionStart hook re-injects it on /clear and /compact (which drop it
      // from history).
      DatabaseService.setTaskContextPrompt(task.id, context);
    }

    DatabaseService.getOrCreateDefaultConversation(task.id);

    postBranchComments(project.id, project.path, task, ghIssueNumbers, adoItems);

    let session: CreateTaskResult['session'] = 'deferred';
    try {
      if (opts.startSession) {
        const started = await startTaskSession(task.id).catch((err: unknown) => {
          const reason = err instanceof Error ? err.message : String(err);
          throw new Error(`Task "${name}" was created, but its session did not start: ${reason}`);
        });
        session = 'needsTrust' in started ? 'needs-trust' : 'started';
      }
    } finally {
      taskEvents.emitChanged(project.id);
    }
    return { task: DatabaseService.getTask(task.id) ?? task, session };
  }

  /**
   * Link issues / work items to an existing task, as the task dialog does at
   * creation: stored (an item already linked is skipped), their content added
   * to the persisted context (re-injected on /clear and /compact, never sent
   * into the running session), and the task's branch commented on each new
   * item (commented, not linked: see below).
   */
  static linkItems(id: string, items: LinkedItem[]): Task {
    const task = DatabaseService.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    const before = task.linkedItems ?? [];
    const added = items.filter(
      (i) => !before.some((b) => b.provider === i.provider && b.id === i.id),
    );
    if (added.length === 0) return task;
    const after = [...before, ...added];
    DatabaseService.setTaskLinkedItems(id, after);
    DatabaseService.setTaskContextPrompt(id, relinkTaskContext(task.contextPrompt, before, after));

    const project = DatabaseService.getProjects().find((p) => p.id === task.projectId);
    if (project) {
      const ghIssueNumbers = added.filter((i) => i.provider === 'github').map((i) => i.id);
      const adoItems = added.filter((i): i is LinkedAdoWorkItem => i.provider === 'ado');
      // No GitHub branch link here: createLinkedBranch creates the branch on
      // the remote (a push behind the task's back), and fails for a branch
      // that is already there. The comment names the branch instead.
      postBranchComments(project.id, project.path, task, ghIssueNumbers, adoItems);
    }
    taskEvents.emitChanged(task.projectId);
    return DatabaseService.getTask(id) ?? task;
  }

  /** Put the task's session to sleep (`claude stop`) and archive the row. */
  static async archive(id: string): Promise<void> {
    // Shells and services would otherwise keep running (and holding ports)
    // for a task nobody sees; restoring starts fresh ones.
    await stopTaskProcesses(id, 'archive');
    // Restoring and opening the task attaches, which wakes the session.
    await stopTaskSession(id, 'task_archived').catch((err) =>
      console.warn('[TaskService] archive: session stop failed:', err),
    );
    const task = DatabaseService.getTask(id);
    DatabaseService.archiveTask(id);
    TelemetryService.capture('task_archived');
    if (task) taskEvents.emitChanged(task.projectId);
  }

  static async restore(id: string): Promise<void> {
    DatabaseService.restoreTask(id);
    TelemetryService.capture('task_restored');
    const task = DatabaseService.getTask(id);
    if (task) taskEvents.emitChanged(task.projectId);
  }

  /**
   * Delete the task: its worktree (as `options` asks), its supervisor session
   * and its row. Branches are only ever deleted when Dash created them, and a
   * missing flag means "keep".
   */
  static async delete(id: string, options: DeleteTaskOptions): Promise<void> {
    const task = DatabaseService.getTask(id);
    if (!task) return;
    const project = DatabaseService.getProjects().find((p) => p.id === task.projectId);
    // Shell and service terminals run in the worktree (and hold its ports);
    // end them before it goes. The agent PTY goes with the session below.
    await stopTaskProcesses(id, 'delete');
    if (task.useWorktree && project) {
      try {
        await worktreeService.removeWorktree(project.path, task.path, task.branch, {
          deleteWorktreeDir: options.deleteWorktreeDir === true,
          deleteLocalBranch: options.deleteLocalBranch === true && task.branchCreatedByDash,
          deleteRemoteBranch: options.deleteRemoteBranch === true && task.branchCreatedByDash,
        });
        TelemetryService.capture('worktree_removed');
      } catch (err) {
        // The row still goes: a task whose worktree is half-gone is worse
        // than a leftover directory.
        console.error(`[TaskService] worktree removal failed for ${task.name}:`, err);
      }
    }

    // Forget the task's supervisor session (transcript kept) while the row
    // still carries the job id.
    await removeTaskSession(id).catch((err) =>
      console.warn('[TaskService] delete: session removal failed:', err),
    );
    DatabaseService.deleteTask(id);
    // Close the ports and liveness watchers, drop any never-consumed initial
    // prompt, and dismiss a lingering ports-setup toast for this task.
    stopPortsConfigWatch(id);
    portLivenessService.forgetTask(id);
    forgetTaskInbox(id);
    forgetTaskNotices(id);
    discardInitialPrompt(id);
    removeShellHistory(id);
    void getTuiHost().cancelForTask(id);
    TelemetryService.capture('task_deleted');
    try {
      removeTaskSettings(id);
    } catch (err) {
      console.warn('[TaskService] delete: settings file removal failed:', err);
    }
    taskEvents.emitChanged(task.projectId);
  }

  /**
   * Delete a project: each task (archived ones too) goes through `delete`,
   * so its session, terminals, worktree and files go as for a single task;
   * then the project row.
   */
  static async deleteProject(projectId: string, options: DeleteTaskOptions): Promise<void> {
    for (const task of DatabaseService.getTasks(projectId)) {
      await TaskService.delete(task.id, options);
    }
    DatabaseService.deleteProject(projectId);
    TelemetryService.capture('project_deleted');
  }
}

/** Explicit flag → the project's `taskDefaults.dashAccess` → off. */
/** The project's new-task defaults (config.json with config.local.json over it). */
function readTaskDefaults(projectPath: string): WorkspaceTaskDefaults | undefined {
  try {
    return loadWorkspaceConfig(projectPath)?.taskDefaults;
  } catch (err) {
    console.warn('[TaskService] could not read the project task defaults:', err);
    return undefined;
  }
}

/**
 * Fire-and-forget: comment the task's branch on each linked GitHub issue / ADO
 * item, worded by whether Dash created the branch or the task reuses one.
 */
function postBranchComments(
  projectId: string,
  projectPath: string,
  task: Pick<Task, 'branch' | 'branchCreatedByDash'>,
  ghIssueNumbers: number[],
  adoItems: LinkedAdoWorkItem[],
): void {
  const { branch, branchCreatedByDash: created } = task;
  for (const num of ghIssueNumbers) {
    GithubService.postBranchComment(projectPath, num, branch, created).catch((err) =>
      console.warn(`[TaskService] failed to link branch to issue #${num}:`, err),
    );
  }
  if (adoItems.length === 0) return;
  const config = ConnectionConfigService.getAdoConfig(projectId);
  if (!config) return;
  for (const wi of adoItems) {
    AzureDevOpsService.postBranchComment(config, wi.id, branch, created).catch((err) =>
      console.warn(`[TaskService] failed to link branch to work item #${wi.id}:`, err),
    );
  }
}
