import * as path from 'path';
import type {
  CreateTaskInput,
  CreateTaskResult,
  DeleteTaskOptions,
  LinkedAdoWorkItem,
  LinkedGithubIssue,
  LinkedItem,
  Project,
  StoredTask,
  Task,
  TaskPatch,
  TasksUnderChoice,
} from '@shared/types';
import type { FolderKept, RemoveWorktreeOptions } from '@main/services/worktree';
import { leftByTaskToast, leftToast, type LeftBehind } from '@shared/systemHealth';
import { mainTaskOf, tasksUnder, underRefusal } from '@shared/mainTask';
import { buildTaskContext, relinkTaskContext } from '@shared/taskContext';
import { caught, ExpectedError } from '@shared/caught';
import { databaseService, FolderOccupiedError } from '@main/db';
import { FolderKeptError, worktreeService } from '@main/services/worktree';
import {
  checkoutBranch,
  getCurrentBranch,
  gitDirs,
  updateBranchToRemote,
} from '@main/services/git';
import {
  connectionConfigService,
  postAdoBranchComment,
  postGithubBranchComment,
} from '@main/services/forge';
import { telemetryService } from '@main/services/telemetry';
import { forgetPortsTask, portsConfigWatcher, setupTaskPorts } from '@main/services/ports';
import { loadWorkspaceConfig } from '@main/services/projects';
import {
  accountsService,
  homeAt,
  homeOf,
  jobOf,
  keyOf,
  scratchpadWatcher,
  sessionConversation,
  sessionTranscriptPath,
  type ClaudeHome,
} from '@main/services/claude';
import { systemHealthService, type StartedProcesses } from '@main/services/health';
import type { WorkspaceTaskDefaults } from '@shared/workspaceConfig';
import { normalizeAddDirs } from '@shared/addDirs';
import { launchOptionsProblem } from '@shared/launchOptions';
import { sessionPtyId } from '@shared/ptyIds';
import { jobKey, sessionsByJob, type JobRef } from '@shared/supervisor';
import { isOrchestratorProject, isOrchestratorTask } from '@shared/orchestrator';
import { IpcError } from '@main/utils/errors';
import { samePath } from '@main/utils/samePath';
import { toastRenderer } from '@main/utils/toast';
import {
  ConversationUnreadableError,
  remoteControlService,
  taskSessionService,
  ptyRegistry,
  forgetSessionTask,
  setTaskSession,
  supervisorService,
  type SleepReason,
} from '@main/services/session';
import { assertAccount, chooseAccount } from './accountChoice';
import { taskEvents } from './taskEvents';
import { taskLifecyclePort } from './taskLifecyclePort';
import { forgetTaskNotices } from './taskNotices';
import { tellFoldersKept, type TaskFolderKept } from './tellFoldersKept';

// Task lifecycle: create, update, archive, restore, delete, adopt. The task
// dialog and the control API both come here, so the side effects happen the
// same way whoever asked.

/** How `createTask` runs: who asked (`builtin`: Dash itself, for the
 *  orchestrator) and which task, if one did, whether it starts the session
 *  itself (the API) or leaves that to the pane that mounts next (the UI), and
 *  the task's id when it is a fixed one. */
export type CreateTaskRunOptions = {
  startSession: boolean;
  source: 'ui' | 'api' | 'builtin';
  createdByTaskId?: string | null;
  id?: string;
};

/**
 * What a task's own new task goes under: the task itself, or beside it when it
 * is under a main task, so nothing nests deeper. Null for a creator that isn't
 * an open task of the project (the orchestrator's is in none).
 */
function placeBeside(projectId: string, creatorId: string): string | null {
  const tasks = databaseService.getTasks(projectId);
  const main = mainTaskOf(tasks, creatorId);
  if (main) return main.id;
  return tasks.some((t) => t.id === creatorId && !t.archivedAt) ? creatorId : null;
}

/**
 * Why Dash's orchestrator can't take these settings, whoever asks: without
 * Dash access it would be a task with no project. Its protection is only
 * whether it may be auto-slept (archive and delete are refused it anyway),
 * and its permission mode is the person's to choose.
 */
function orchestratorRefusal(settings: Pick<TaskPatch, 'dashAccess'>): string | null {
  return settings.dashAccess === false ? "Dash's orchestrator keeps Dash access" : null;
}

/**
 * The orchestrator and its project stay as long as Dash does: an archive or a
 * delete of either is refused, from IPC and the control API alike. Checked
 * before any other refusal (a task's protection among them), so the reason
 * given is the one that holds.
 */
function assertNotOrchestrator(what: { taskId: string } | { projectId: string }): void {
  if ('taskId' in what ? isOrchestratorTask(what.taskId) : isOrchestratorProject(what.projectId)) {
    throw new IpcError("Dash's orchestrator can't be archived or deleted", 'VALIDATION');
  }
}

/**
 * The orchestrator's project holds its one task, made at boot
 * (ensureOrchestratorTask): it takes no other, created or adopted.
 */
function assertTakesTasks(projectId: string): void {
  if (isOrchestratorProject(projectId)) {
    throw new IpcError("Dash's orchestrator's project holds only the orchestrator", 'VALIDATION');
  }
}

/** Refuses to put `task` (null: a new one) under `mainId` where the one level doesn't allow it. */
function assertGoesUnder(projectId: string, mainId: string, task: StoredTask | null): void {
  const refusal = underRefusal(databaseService.getTasks(projectId), mainId, task);
  if (refusal) throw new IpcError(refusal, 'VALIDATION');
}

/**
 * The session `mainId`'s conversation is in now, for a new task to start as a
 * copy of; refused where the task starts in another home (`startsIn`): Claude
 * Code finds a conversation only in its own.
 */
function conversationOf(mainId: string, startsIn: ClaudeHome): { sessionId: string; home: string } {
  const main = databaseService.getTask(mainId);
  const transcript = main && sessionTranscriptPath(main);
  const exists = main ? sessionConversation(main) : 'no';
  if (main && exists === 'unknown') throw new ConversationUnreadableError(homeOf(main));
  if (!transcript || exists === 'no') {
    throw new IpcError(`"${main?.name}" has no conversation to copy yet`, 'VALIDATION');
  }
  const home = homeOf(main).id;
  if (home !== startsIn.id) {
    throw new IpcError(
      `The conversation of "${main.name}" is on ${accountsService.nameOf(home)}, so only a task on that account can start with a copy`,
      'VALIDATION',
    );
  }
  return { sessionId: path.basename(transcript, '.jsonl'), home };
}

/**
 * Before a main task goes: the open tasks under it are archived too or moved
 * out, as the person chose. With no choice (an agent's try) it is refused, so
 * none is put to sleep, or left with no main task, unasked.
 */
async function settleTasksUnder(
  main: StoredTask,
  choice: TasksUnderChoice | undefined,
): Promise<void> {
  const under = tasksUnder(databaseService.getTasks(main.projectId), main.id);
  if (under.length === 0) return;
  if (!choice) {
    const are = under.length === 1 ? '1 open task is' : `${under.length} open tasks are`;
    throw new IpcError(
      `${are} under "${main.name}": archive them first, or a person can archive or move them with it in Dash`,
      'CONFLICT',
    );
  }
  if (choice === 'archive') await Promise.all(under.map((t) => archiveTask(t.id)));
  else for (const t of under) databaseService.updateTask(t.id, { parentTaskId: null });
}

/** End a task's shell and service terminals and its language servers (not its agent pane). */
async function stopTaskProcesses(taskId: string, why: string): Promise<void> {
  const task = databaseService.getTask(taskId);
  await Promise.all([
    ...ptyRegistry
      .listForTask(taskId, { kinds: ['shell', 'service'] })
      .map((ptyId) =>
        ptyRegistry
          .kill(ptyId)
          .catch((err) => caught('taskLifecycle.kill', err, `${why}: ${ptyId} was not killed`)),
      ),
    task ? taskLifecyclePort().disposeLanguageServers(task.path) : undefined,
  ]);
}

/** What a task's session leaves running when it ends: `claude stop` leaves a background command
 *  running, `claude rm` one that ignores SIGTERM. */
interface LeftRunning {
  /** Notes what the session has started. While it runs: after, nothing ties that to it. */
  read: () => Promise<void>;
  /** The session would not stop, so it may still run, and what it started stays. */
  sessionGoesOn: (err: unknown) => void;
  /** Ends what was noted, once the session is gone, and returns what may still run. Never rejects.
   *  The person has to be told (`tellLeftRunning`): little in Dash shows it any more. */
  end: () => Promise<LeftBehind | null>;
}

/** Tells the person, once, what a task, or a project's tasks, may have left running. */
function tellLeftRunning(
  where: { id: string; name: string },
  left: { description: string; whole: string },
): void {
  toastRenderer({
    kind: 'warning',
    title: `${where.name} may have left something running`,
    ...left,
    key: `left-running:${where.id}`,
    lasting: true,
  });
}

function tellLeftByTask(
  project: { id: string; name: string },
  tasks: readonly { name: string; left: LeftBehind | null }[],
): void {
  const told = tasks.flatMap(({ name, left }) => (left ? { name, left } : []));
  if (told.length > 0) tellLeftRunning(project, leftByTaskToast(told));
}

/** Tells the person what deleting one task left on the machine. */
function tellLeftBehind(
  task: { id: string; name: string },
  { left, folderKept }: DeletedTask,
): void {
  if (left) tellLeftRunning(task, leftToast(left));
  if (folderKept) tellFoldersKept(task.id, [{ name: task.name, kept: folderKept }]);
}

function leftRunningOf(taskId: string, why: string): LeftRunning {
  let started: StartedProcesses | null = null;
  let isUnread = false;
  let goesOn = false;

  const endStarted = async (): Promise<LeftBehind | null> => {
    try {
      return started && (await systemHealthService.endSurvivors(started));
    } catch (err) {
      caught('taskLifecycle.endSurvivors', err, `${why}: what ${taskId} left may still run`);
      return { processes: [], reason: 'Dash could not check what still runs.' };
    }
  };
  const end = async (): Promise<LeftBehind | null> => {
    if (goesOn) {
      const processes = started ? await systemHealthService.stillRunningOf(started) : [];
      return {
        processes,
        reason: "Dash could not stop the task's session, which may still run.",
      };
    }
    const left = await endStarted();
    if (!isUnread) return left;
    const unread =
      'Look for what you started there: Dash could not read all its session was running.';
    return {
      processes: left?.processes ?? [],
      reason: left ? `${left.reason} ${unread}` : unread,
    };
  };

  return {
    read: async () => {
      try {
        started = await systemHealthService.sessionProcesses(taskId, started);
        isUnread = false;
      } catch (err) {
        caught(
          'taskLifecycle.sessionProcesses',
          err,
          `${why}: the session's processes were not read`,
        );
        isUnread = true;
      }
    },
    sessionGoesOn: (err) => {
      caught('taskLifecycle.stopSession', err, `${why}: ${taskId}'s session was not stopped`);
      const mayRun = supervisorService.mayRun(jobOf(databaseService.getTask(taskId)));
      const ran = started !== null && started.sessionPid !== null;
      goesOn = ran || isUnread || mayRun;
    },
    end,
  };
}

const PROMPT_KEPT = "Its prompt is kept and goes with the task's next start: don't send it again.";

/** Stops the task's session for good; what it leaves running is the caller's to end, once the
 *  task can't wake it. */
async function stopSession(taskId: string, reason: SleepReason): Promise<LeftRunning> {
  const left = leftRunningOf(taskId, reason);
  try {
    await taskSessionService.stop(taskId, reason, left.read);
  } catch (err) {
    left.sessionGoesOn(err);
  }
  return left;
}

export async function createTask(
  input: CreateTaskInput,
  opts: CreateTaskRunOptions,
): Promise<CreateTaskResult> {
  const project = databaseService.getProject(input.projectId);
  if (!project) throw new Error(`Project not found: ${input.projectId}`);
  if (opts.source !== 'builtin') assertTakesTasks(project.id);
  if (isOrchestratorProject(project.id)) {
    const refusal = orchestratorRefusal(input);
    if (refusal) throw new IpcError(refusal, 'VALIDATION');
  }
  // Before the worktree, as every refusal here: it must leave nothing behind.
  if (input.parentTaskId) assertGoesUnder(project.id, input.parentTaskId, null);
  if (input.account) assertAccount(input.account);
  const startsIn = input.account
    ? accountsService.home(input.account)!
    : homeAt({ scope: 'newTask', projectId: project.id, mainTaskId: input.parentTaskId ?? null });
  const copied =
    input.copyConversation && input.parentTaskId
      ? conversationOf(input.parentTaskId, startsIn)
      : null;
  const { name, linkedItems, contextPrompt } = input;
  const projectDefaults = readTaskDefaults(project.path);
  const extraArgs = input.extraArgs ?? projectDefaults?.extraArgs;
  const addDirs = normalizeAddDirs(input.addDirs ?? projectDefaults?.addDirs);
  const problem = launchOptionsProblem({ extraArgs: extraArgs ?? null, addDirs, env: input.env });
  if (problem) throw new IpcError(problem, 'VALIDATION');
  // Before the worktree: a refused env must leave nothing behind.
  if (input.env && Object.keys(input.env).length > 0) databaseService.assertTaskEnvWritable();

  // saveTask enforces the folder rule (folderSharing); check it before the
  // checkout too, or a refused task would still switch the occupant's
  // branch. A plain folder's tasks share it.
  if (input.kind === 'in-place-checkout' || input.kind === 'in-place-no-git') {
    const branch = input.kind === 'in-place-checkout' ? input.branch : '';
    const occupant = databaseService.findFolderOccupant(project.id, project.path, branch);
    if (occupant) {
      throw new FolderOccupiedError(
        `Cannot run "${name}" in ${project.path}: active task "${occupant.name}" already uses this folder. Archive it first.`,
      );
    }
  }

  const ghItems = linkedItems?.filter((i): i is LinkedGithubIssue => i.provider === 'github') ?? [];
  const adoItems = linkedItems?.filter((i): i is LinkedAdoWorkItem => i.provider === 'ado') ?? [];
  const ghIssueNumbers = ghItems.map((i) => i.id);

  let worktreeInfo: { branch: string; path: string } | null = null;
  switch (input.kind) {
    case 'worktree-new-branch': {
      worktreeInfo = await worktreeService.createWorktree(project.path, name, {
        baseRef: input.baseRef,
        projectId: project.id,
      });
      telemetryService.capture('worktree_created');
      break;
    }
    case 'worktree-existing': {
      // Before creation, so a diverged branch aborts without a half-built worktree.
      if (input.updateFromRemote) {
        await updateBranchToRemote(project.path, input.branch);
      }
      worktreeInfo = await worktreeService.createWorktreeFromExistingBranch(
        project.path,
        name,
        input.branch,
        { projectId: project.id },
      );
      telemetryService.capture('worktree_created_existing_branch');
      break;
    }
    case 'in-place-checkout': {
      // Fast-forward to remote before switching, when requested, so a diverged
      // branch aborts before we touch the working tree.
      if (input.updateFromRemote) {
        await updateBranchToRemote(project.path, input.branch);
      }
      await checkoutBranch(project.path, input.branch);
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

  let task: StoredTask | undefined;
  try {
    // Again: while git built the worktree, the main task may have moved or closed.
    if (input.parentTaskId) assertGoesUnder(project.id, input.parentTaskId, null);
    task = databaseService.saveTask({
      id: opts.id,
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
      parentTaskId:
        input.parentTaskId === undefined && opts.createdByTaskId
          ? placeBeside(project.id, opts.createdByTaskId)
          : (input.parentTaskId ?? null),
      createdByTaskId: opts.createdByTaskId,
    });

    if (input.account) await chooseAccount({ scope: 'task', id: task.id }, input.account);
    if (copied) databaseService.setForkedFrom(task.id, copied);

    // SQLite is the only record of which ports are taken; the agent's spawn
    // reads its env from there. In-place tasks share the project dir and get none.
    if (task.useWorktree) {
      try {
        setupTaskPorts({ taskId: task.id, worktreePath: task.path });
        portsConfigWatcher.watch(task.id, task.path);
      } catch (err) {
        caught('taskLifecycle.setupPorts', err, 'the ports were not set up');
      }
    }

    const context = buildTaskContext(contextPrompt, linkedItems);
    const prompt = [context, input.initialPrompt?.trim()].filter(Boolean).join('\n\n');
    if (prompt) {
      // Submitted as the first message of the first dispatch, so the agent acts
      // on it instead of only receiving silent SessionStart context.
      taskSessionService.setInitialPrompt(task.id, prompt);
    }
    if (context) {
      // The context (not the one-shot instruction) is also persisted so the
      // SessionStart hook re-injects it on /clear and /compact (which drop it
      // from history).
      databaseService.setTaskContextPrompt(task.id, context);
    }
    if (input.remoteControl) remoteControlService.want(task.id, true);
  } catch (err) {
    await discardFailedCreate(project.path, input.kind, worktreeInfo, task);
    throw err;
  }

  if (input.kind === 'worktree-new-branch' && input.pushRemote && worktreeInfo) {
    worktreeService.publishBranch(worktreeInfo.path, worktreeInfo.branch, ghIssueNumbers);
  }
  telemetryService.capture('task_created', {
    kind: input.kind,
    source: opts.source,
    from_issue: ghItems.length + adoItems.length > 0,
    unattended: task.denyInsteadOfPrompting,
    under_main: task.parentTaskId !== null,
    copied_conversation: copied !== null,
  });
  taskEvents.emitCreated(task.id);
  postBranchComments(project, task, ghIssueNumbers, adoItems);

  let session: CreateTaskResult['session'] = 'deferred';
  try {
    if (opts.startSession) {
      const started = await taskSessionService.start(task.id).catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err);
        // Asked of the row: a start can fail after its job took the prompt.
        const kept = databaseService.getPendingPrompt(task.id) !== null;
        throw new ExpectedError(
          `Task "${name}" was created, but its session did not start: ${reason}${kept ? `\n${PROMPT_KEPT}` : ''}`,
          { cause: err },
        );
      });
      session = 'needsTrust' in started ? 'needs-trust' : 'started';
    }
  } finally {
    taskEvents.emitChanged(project.id);
  }
  return { task: databaseService.getTask(task.id) ?? task, session };
}

/**
 * Change a task's name, flags, main task and launch settings: every check before the
 * write, so a refused patch changes nothing. A name and the favourite apply
 * at once; protection at the next archive or delete over dashctl; the mode,
 * model, Dash access and launch options at the next session start, which the
 * caller makes when a session runs (applySessionSetting, tasks.configure).
 */
export function updateTask(id: string, patch: TaskPatch): StoredTask {
  const task = databaseService.getTask(id);
  if (!task) throw new IpcError(`No Dash task ${id}`, 'NOT_FOUND');
  if (Object.values(patch).every((value) => value === undefined)) {
    throw new IpcError('Nothing to update', 'VALIDATION');
  }
  const orchestrator = isOrchestratorTask(id);
  const refusal = orchestrator ? orchestratorRefusal(patch) : null;
  if (refusal) throw new IpcError(refusal, 'VALIDATION');
  const problem =
    patch.launchOptions &&
    launchOptionsProblem({
      ...patch.launchOptions,
      session: orchestrator ? 'orchestrator' : 'task',
    });
  if (problem) throw new IpcError(problem, 'VALIDATION');
  if (patch.parentTaskId) assertGoesUnder(task.projectId, patch.parentTaskId, task);
  databaseService.updateTask(id, patch);
  if (patch.parentTaskId !== undefined) {
    telemetryService.capture('task_moved', { to: patch.parentTaskId ? 'under' : 'out' });
  }
  taskEvents.emitChanged(task.projectId);
  return databaseService.getTask(id) ?? task;
}

/** Link issues / work items to a task as the dialog does at creation: stored,
 *  added to the persisted context (re-injected on /clear and /compact, never
 *  sent to the running session), its settings file rewritten for that, and
 *  the branch commented on each new item. One linked without its text
 *  (`textUnread`) is replaced by the one given; one linked with it stays. */
export function linkTaskItems(id: string, items: LinkedItem[]): StoredTask {
  const task = databaseService.getTask(id);
  if (!task) throw new Error(`Task not found: ${id}`);
  const before = task.linkedItems ?? [];
  const storedOf = (i: LinkedItem) =>
    before.find((b) => b.provider === i.provider && b.id === i.id);
  const taken = items.filter((i) => {
    const stored = storedOf(i);
    return !stored || (stored.provider === 'ado' && stored.textUnread);
  });
  if (taken.length === 0) return task;
  const added = taken.filter((i) => !storedOf(i));
  const after = [
    ...before.map((b) => taken.find((i) => i.provider === b.provider && i.id === b.id) ?? b),
    ...added,
  ];
  databaseService.setTaskLinkedItems(id, after);
  databaseService.setTaskContextPrompt(id, relinkTaskContext(task.contextPrompt, before, after));
  // A running session re-injects the new context on a reset once it has read
  // the file again, at its next respawn.
  taskSessionService.refreshSettings(id);

  const project = databaseService.getProject(task.projectId);
  if (project) {
    const ghIssueNumbers = added.filter((i) => i.provider === 'github').map((i) => i.id);
    const adoItems = added.filter((i): i is LinkedAdoWorkItem => i.provider === 'ado');
    // No GitHub branch link here: createLinkedBranch creates the branch on
    // the remote (a push behind the task's back), and fails for a branch
    // that is already there. The comment names the branch instead.
    postBranchComments(project, task, ghIssueNumbers, adoItems);
  }
  taskEvents.emitChanged(task.projectId);
  return databaseService.getTask(id) ?? task;
}

/** Put the task's session to sleep (`claude stop`) and archive the row. Resolves then: what the
 *  session left running takes seconds more to end, and `ended` tells what of it goes on. */
export async function archiveTask(
  id: string,
  options: { tasksUnder?: TasksUnderChoice } = {},
): Promise<{ ended: Promise<LeftBehind | null> }> {
  assertNotOrchestrator({ taskId: id });
  const main = databaseService.getTask(id);
  if (main) await settleTasksUnder(main, options.tasksUnder);
  // Shells and services would otherwise keep running (and holding ports)
  // for a task nobody sees; restoring starts fresh ones.
  await stopTaskProcesses(id, 'archive');
  // Restoring and opening the task attaches, which wakes the session.
  const left = await stopSession(id, 'task_archived');
  // At once: a session woken before the row is archived would stay awake.
  const task = databaseService.getTask(id);
  databaseService.archiveTask(id);
  // As at boot: an archived task's ports.json isn't followed.
  portsConfigWatcher.unwatch(id);
  telemetryService.capture('task_archived');
  if (task) taskEvents.emitChanged(task.projectId);
  const tell = (behind: LeftBehind | null): LeftBehind | null => {
    if (behind) tellLeftRunning({ id, name: task?.name ?? 'A task' }, leftToast(behind));
    return behind;
  };
  return { ended: left.end().then(tell) };
}

export async function restoreTask(id: string): Promise<void> {
  databaseService.restoreTask(id);
  telemetryService.capture('task_restored');
  const task = databaseService.getTask(id);
  if (!task) return;
  portsConfigWatcher.followTask(task);
  taskEvents.emitChanged(task.projectId);
}

/** What a deleted task leaves on the machine, null for nothing. */
export interface DeletedTask {
  /** What its session may have left running. */
  left: LeftBehind | null;
  /** Its folder, when that was to go and could not. */
  folderKept: FolderKept | null;
}

/** Delete the task's worktree (as `options` asks), supervisor session and row.
 *  Branches go only when Dash created them; a missing flag means "keep". */
export async function deleteTask(id: string, options: DeleteTaskOptions): Promise<DeletedTask> {
  const task = databaseService.getTask(id);
  // Before the tasks under it are touched: this one is refused whatever is chosen for them.
  assertNotOrchestrator({ taskId: id });
  if (task) await settleTasksUnder(task, options.tasksUnder);
  const deleted = await deleteTaskUntold(id, options);
  if (task) tellLeftBehind(task, deleted);
  return deleted;
}

/**
 * Whether another task of the same repository, archived ones and those of
 * another project on it too, has `task`'s branch. Git can't say: it knows
 * worktrees, and a task whose worktree is gone still needs its branch.
 */
function hasBranchInOtherTask(task: StoredTask): boolean {
  const projects = databaseService.getListedProjects();
  const own = projects.find((p) => p.id === task.projectId);
  const repo = own && gitDirs(own.path)?.commonDir;
  const isSameRepo = (project: Project) => {
    if (project === own) return true;
    const other = repo && gitDirs(project.path)?.commonDir;
    return !!other && samePath(repo, other);
  };
  return projects.some(
    (project) =>
      databaseService
        .getTasks(project.id)
        .some((t) => t.id !== task.id && t.branch === task.branch) && isSameRepo(project),
  );
}

/** `deleteTask`, but what it leaves is the caller's to tell the person. */
async function deleteTaskUntold(id: string, options: DeleteTaskOptions): Promise<DeletedTask> {
  assertNotOrchestrator({ taskId: id });
  const task = databaseService.getTask(id);
  if (!task) return { left: null, folderKept: null };
  const mayDeleteBranch = task.branchCreatedByDash && !hasBranchInOtherTask(task);
  const { removed, left, folderKept } = await discardTask(task, {
    deleteWorktreeDir: options.deleteWorktreeDir === true,
    deleteLocalBranch: options.deleteLocalBranch === true && mayDeleteBranch,
    deleteRemoteBranch: options.deleteRemoteBranch === true && mayDeleteBranch,
  });
  if (removed) telemetryService.capture('worktree_removed');
  telemetryService.capture('task_deleted');
  taskEvents.emitChanged(task.projectId);
  return { left, folderKept };
}

/**
 * Archive a project: every live session in it sleeps (`claude stop`), and what
 * it left running ends after, as with an archived task. Its tasks keep their own archived state, so
 * restoring the project brings it back as it was.
 */
export async function archiveProject(projectId: string): Promise<void> {
  assertNotOrchestrator({ projectId });
  const live = databaseService.getTasks(projectId).filter((t) => t.jobId && !t.archivedAt);
  const leftRunning = await Promise.all(live.map((t) => stopSession(t.id, 'project_archived')));
  databaseService.setProjectArchived(projectId, true);
  // As at boot: an archived project's tasks' ports.json aren't followed.
  for (const t of databaseService.getTasks(projectId)) portsConfigWatcher.unwatch(t.id);
  telemetryService.capture('project_archived');
  const project = databaseService.getProject(projectId);
  void Promise.all(
    leftRunning.map(async (left, i) => ({ name: live[i]!.name, left: await left.end() })),
  ).then((tasks) => tellLeftByTask({ id: projectId, name: project?.name ?? 'A project' }, tasks));
}

export function restoreProject(projectId: string): void {
  databaseService.setProjectArchived(projectId, false);
  for (const t of databaseService.getTasks(projectId)) portsConfigWatcher.followTask(t);
  telemetryService.capture('project_restored');
}

/**
 * Turn a supervisor session Dash doesn't own into a task at its cwd. The
 * branch is read from the folder; the task uses a worktree when the cwd is
 * a linked worktree of its repository (its git dir isn't the common one).
 */
export async function adoptSession(projectId: string, job: JobRef): Promise<StoredTask> {
  assertTakesTasks(projectId);
  const { jobId } = job;
  const key = jobKey(job);
  const row = sessionsByJob(await supervisorService.refresh('adopt')).get(key);
  if (!row) throw new IpcError(`Session ${jobId} is no longer listed`, 'NOT_FOUND');
  if (databaseService.getTasksWithSessions().some((task) => keyOf(jobOf(task)!) === key)) {
    throw new IpcError('That session already belongs to a task', 'VALIDATION');
  }
  // A plain folder, or git that can't tell: in place, with no branch label.
  const dirs = gitDirs(row.cwd);
  const branch = dirs ? ((await getCurrentBranch(row.cwd)) ?? '') : '';
  await ptyRegistry.kill(sessionPtyId(job));
  const task = databaseService.saveTask({
    projectId,
    name: row.name || `session ${jobId}`,
    branch,
    path: row.cwd,
    useWorktree: !!dirs && dirs.gitDir !== dirs.commonDir,
  });
  setTaskSession(task.id, { jobId, sessionId: row.sessionId ?? null, home: job.home });
  portsConfigWatcher.followTask(task);
  telemetryService.capture('session_adopted');
  taskEvents.emitChanged(projectId);
  return databaseService.getTask(task.id) ?? task;
}

/** Delete a project: each task, archived ones too, through `delete`; then the row. */
export async function deleteProject(projectId: string, options: DeleteTaskOptions): Promise<void> {
  assertNotOrchestrator({ projectId });
  const project = databaseService.getProject(projectId);
  const deleted: { name: string; left: LeftBehind | null }[] = [];
  const foldersKept: TaskFolderKept[] = [];
  try {
    for (const { id, name } of databaseService.getTasks(projectId)) {
      const { left, folderKept } = await deleteTaskUntold(id, options);
      deleted.push({ name, left });
      if (folderKept) foldersKept.push({ name, kept: folderKept });
    }
  } finally {
    tellLeftByTask({ id: projectId, name: project?.name ?? 'A project' }, deleted);
    tellFoldersKept(projectId, foldersKept);
  }
  databaseService.deleteProject(projectId);
  connectionConfigService.removeAdoConfig(projectId);
  telemetryService.capture('project_deleted');
}

/**
 * Everything a delete does but announce it: end the task's processes and
 * session, remove its worktree as `options` says, and drop its row and what
 * each package holds for it. Says whether the worktree was removed, and
 * what is left.
 */
async function discardTask(
  task: StoredTask,
  options: RemoveWorktreeOptions,
): Promise<DeletedTask & { removed: boolean }> {
  const project = databaseService.getProject(task.projectId);
  // The ports.json watch holds .dash/ open (Windows refuses to delete it), and
  // its debounced re-read must not run in a folder being deleted; forgetting
  // it first also refuses a page's ports hold during the awaits below.
  forgetPortsTask(task.id);
  // Shell and service terminals run in the worktree (and hold its ports);
  // end them before it goes.
  await stopTaskProcesses(task.id, 'delete');
  // Forget the task's supervisor session (transcript kept) while the row
  // still carries the job id, and before the worktree goes: the removal
  // waits for a session start in flight, which must not run in a folder
  // being deleted. The agent PTY goes with it.
  const leftRunning = leftRunningOf(task.id, 'delete');
  return taskSessionService.remove(task.id, {
    whileRunning: leftRunning.read,
    wouldNotStop: leftRunning.sessionGoesOn,
    discard: async () => {
      const left = await leftRunning.end();
      return { ...(await discardFolderAndRow(task, project, options)), left };
    },
  });
}

/** The rest of `discardTask`, once its processes and session have ended. */
async function discardFolderAndRow(
  task: StoredTask,
  project: Project | undefined,
  options: RemoveWorktreeOptions,
): Promise<{ removed: boolean; folderKept: FolderKept | null }> {
  let removed = false;
  let folderKept: FolderKept | null = null;
  if (task.useWorktree && project) {
    try {
      await worktreeService.removeWorktree(project.path, task.path, task.branch, options);
      removed = true;
    } catch (err) {
      // The row still goes: a task whose worktree is half-gone is worse
      // than a leftover directory.
      caught('taskLifecycle.removeWorktree', err, `the worktree of ${task.name} stays`);
      if (options.deleteWorktreeDir && err instanceof FolderKeptError) folderKept = err.kept;
    }
  }
  databaseService.deleteTask(task.id);
  // Again for the liveness probes: a page's ports hold during the awaits above
  // restarts them, and with the row gone none can again.
  forgetPortsTask(task.id);
  forgetSessionTask(task.id);
  forgetTaskNotices(task.id);
  scratchpadWatcher.forget(task.id);
  taskLifecyclePort().forgetConversation(task.id);
  void taskLifecyclePort().cancelWizards(task.id);
  return { removed, folderKept };
}

/**
 * Undo a create that failed after its folder was set up, quietly, so no row,
 * worktree or local branch Dash made outlives it; the failure itself is the
 * caller's to rethrow. The branch isn't published until the create succeeds.
 */
async function discardFailedCreate(
  projectPath: string,
  kind: CreateTaskInput['kind'],
  worktree: { branch: string; path: string } | null,
  task: StoredTask | undefined,
): Promise<void> {
  const options: RemoveWorktreeOptions = {
    deleteWorktreeDir: true,
    deleteLocalBranch: kind === 'worktree-new-branch',
    deleteRemoteBranch: false,
  };
  try {
    if (task) {
      tellLeftBehind(task, await discardTask(task, options));
    } else if (worktree) {
      await worktreeService.removeWorktree(projectPath, worktree.path, worktree.branch, options);
    }
  } catch (err) {
    caught('taskLifecycle.rollBack', err, 'a failed create was not rolled back');
  }
}

/** The project's new-task defaults (config.json with config.local.json over it). */
function readTaskDefaults(projectPath: string): WorkspaceTaskDefaults | undefined {
  try {
    return loadWorkspaceConfig(projectPath)?.taskDefaults;
  } catch (err) {
    caught('taskLifecycle.taskDefaults', err, "the project's task defaults were not read");
    return undefined;
  }
}

/** Fire-and-forget: comment the branch on each linked GitHub issue / ADO item. */
function postBranchComments(
  project: Pick<Project, 'id' | 'path' | 'gitRemote'>,
  task: Pick<Task, 'branch' | 'branchCreatedByDash'>,
  ghIssueNumbers: number[],
  adoItems: LinkedAdoWorkItem[],
): void {
  const { branch, branchCreatedByDash: created } = task;
  for (const num of ghIssueNumbers) {
    postGithubBranchComment(project.path, num, branch, created).catch((err) =>
      caught('taskLifecycle.commentOnIssue', err, `the branch is not named on issue #${num}`),
    );
  }
  if (adoItems.length === 0) return;
  const access = connectionConfigService.getAdoAccess(project.id, project.gitRemote ?? null);
  if (!access) return;
  for (const wi of adoItems) {
    postAdoBranchComment(access, wi.id, branch, created).catch((err) =>
      caught(
        'taskLifecycle.commentOnWorkItem',
        err,
        `the branch is not named on work item #${wi.id}`,
      ),
    );
  }
}
