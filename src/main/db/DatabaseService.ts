import { eq, desc, and, isNull, ne, asc, sql, isNotNull } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { initDb, getDb } from './client';
import { runMigrations, type MigrationPorts } from './migrate';
import {
  projects,
  tasks,
  conversations,
  taskPorts,
  featureDismissals,
  taskSessions,
} from './schema';
import type {
  Project,
  Task,
  Conversation,
  LinkedItem,
  TokenStatsRollup,
  PermissionMode,
  TaskModel,
  TaskLaunchOptions,
  TaskStatus,
  TaskPort,
  PortSource,
} from '@shared/types';
import { isPermissionMode } from '@shared/types';
import { FolderOccupiedError } from './FolderOccupiedError';
import { canShareFolder } from '@shared/folderSharing';
import { normalizeAddDirs } from '@shared/addDirs';
import { isTaskEffort } from '@shared/effort';

/** `add_dirs` as stored: a JSON array, null for none. */
function addDirsJson(folders: readonly string[] | undefined): string | null {
  const list = normalizeAddDirs(folders);
  return list.length > 0 ? JSON.stringify(list) : null;
}

/** `env` as stored: a JSON object, null for none. */
function envJson(env: Readonly<Record<string, string>> | undefined): string | null {
  return env && Object.keys(env).length > 0 ? JSON.stringify(env) : null;
}

/** `env` as read: a broken value, or a non-string value, reads as none. */
function parseEnv(value: string | null): Record<string, string> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'),
    );
  } catch {
    return {};
  }
}

/** `add_dirs` as read: a broken value reads as none. */
function parseAddDirs(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? normalizeAddDirs(parsed.filter((f): f is string => typeof f === 'string'))
      : [];
  } catch {
    return [];
  }
}
import { UNWIRED_PROJECT_WATCHES, type ProjectWatchPort } from './projectWatches';

function normalizePermissionMode(value: string | null | undefined): PermissionMode {
  return isPermissionMode(value) ? value : 'default';
}

const TASK_MODELS: readonly TaskModel[] = ['default', 'opus', 'sonnet', 'haiku', 'fable'];
function normalizeModel(value: string | null | undefined): TaskModel {
  return TASK_MODELS.includes(value as TaskModel) ? (value as TaskModel) : 'default';
}

function normalizeTaskStatus(value: string | null | undefined): TaskStatus {
  return value === 'active' ? 'active' : 'idle';
}

export class DatabaseService {
  private static initialized = false;
  private static watches: ProjectWatchPort = UNWIRED_PROJECT_WATCHES;

  /** Open the database and migrate it; `watches` follow the project list from here on. */
  static initialize({
    watches,
    ...migration
  }: MigrationPorts & { watches: ProjectWatchPort }): void {
    if (this.initialized) return;
    this.watches = watches;
    initDb();
    runMigrations(migration);
    this.initialized = true;
  }

  // ── Projects ─────────────────────────────────────────────

  static getProjects(): Project[] {
    const db = getDb();
    const rows = db.select().from(projects).all();
    return rows.map(this.mapProject);
  }

  static saveProject(data: Partial<Project> & { name: string; path: string }): Project {
    const db = getDb();
    const id = data.id || randomUUID();
    const now = new Date().toISOString();

    db.insert(projects)
      .values({
        id,
        name: data.name,
        path: data.path,
        isGitRepo: data.isGitRepo ?? true,
        gitRemote: data.gitRemote ?? null,
        gitBranch: data.gitBranch ?? null,
        baseRef: data.baseRef ?? null,
        // A new project's existing memories aren't news.
        memorySeenAt: Date.now(),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: projects.id,
        set: {
          name: data.name,
          path: data.path,
          isGitRepo: data.isGitRepo ?? true,
          gitRemote: data.gitRemote ?? null,
          gitBranch: data.gitBranch ?? null,
          baseRef: data.baseRef ?? null,
          updatedAt: now,
        },
      })
      .run();

    const rows = db.select().from(projects).where(eq(projects.id, id)).all();
    // Every way a project is added or moved comes through here: keep its memory watched.
    this.watches.syncMemoryWatches(this.getProjects());
    this.watches.syncGitPresenceWatches(this.getProjects());
    return this.mapProject(rows[0]!);
  }

  static deleteProject(id: string): void {
    const db = getDb();
    db.delete(projects).where(eq(projects.id, id)).run();
    this.watches.syncMemoryWatches(this.getProjects());
    this.watches.syncGitPresenceWatches(this.getProjects());
  }

  static setProjectArchived(id: string, archived: boolean): void {
    const db = getDb();
    const now = new Date().toISOString();
    db.update(projects)
      .set({ archivedAt: archived ? now : null, updatedAt: now })
      .where(eq(projects.id, id))
      .run();
    this.watches.syncGitPresenceWatches(this.getProjects());
  }

  /** When the project's memory was last seen (epoch ms); null for an unknown project. */
  static getMemorySeenAt(id: string): number | null {
    const db = getDb();
    const row = db
      .select({ at: projects.memorySeenAt })
      .from(projects)
      .where(eq(projects.id, id))
      .get();
    return row?.at ?? null;
  }

  static setMemorySeenAt(id: string, at: number): void {
    const db = getDb();
    db.update(projects).set({ memorySeenAt: at }).where(eq(projects.id, id)).run();
  }

  /** True when the task is archived or belongs to an archived project. */
  static isTaskShelved(task: Task): boolean {
    if (task.archivedAt) return true;
    const db = getDb();
    const row = db
      .select({ archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, task.projectId))
      .get();
    return !!row?.archivedAt;
  }

  /**
   * True when the user dismissed the given TUI feature for this project
   * ("Never for this project"). The wizard:requestStart IPC short-circuits on it.
   */
  static isFeatureDismissed(projectId: string, featureId: string): boolean {
    const db = getDb();
    const row = db
      .select({ at: featureDismissals.dismissedAt })
      .from(featureDismissals)
      .where(
        and(eq(featureDismissals.projectId, projectId), eq(featureDismissals.featureId, featureId)),
      )
      .get();
    return Boolean(row);
  }

  static markFeatureDismissed(projectId: string, featureId: string): void {
    const db = getDb();
    db.insert(featureDismissals)
      .values({ projectId, featureId, dismissedAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();
  }

  // ── Tasks ────────────────────────────────────────────────

  static getTasks(projectId: string): Task[] {
    const db = getDb();
    const rows = db
      .select()
      .from(tasks)
      .where(eq(tasks.projectId, projectId))
      .orderBy(asc(tasks.sortOrder), desc(tasks.createdAt))
      .all();
    return rows.map(this.mapTask);
  }

  /**
   * The active in-place task `branch` can't share `path` with (folderSharing:
   * a task on a branch needs its folder to itself; branchless tasks share
   * one), or null when the folder is free for it. The load-bearing check of
   * that rule: create, save and restore all come here; TaskModal's gating is
   * best-effort.
   */
  static findFolderOccupant(
    projectId: string,
    path: string,
    branch: string,
    excludeId?: string,
  ): { id: string; name: string } | null {
    const db = getDb();
    const conditions = [
      eq(tasks.projectId, projectId),
      eq(tasks.path, path),
      eq(tasks.useWorktree, false),
      isNull(tasks.archivedAt),
    ];
    if (excludeId) conditions.push(ne(tasks.id, excludeId));
    const rows = db
      .select({ id: tasks.id, name: tasks.name, branch: tasks.branch })
      .from(tasks)
      .where(and(...conditions))
      .all();
    const occupant = rows.find((row) => !canShareFolder({ branch }, row));
    return occupant ? { id: occupant.id, name: occupant.name } : null;
  }

  static saveTask(
    data: Partial<Task> & { projectId: string; name: string; branch: string; path: string },
  ): Task {
    const db = getDb();
    const id = data.id || randomUUID();
    const now = new Date().toISOString();

    if (data.useWorktree === false) {
      const conflict = this.findFolderOccupant(data.projectId, data.path, data.branch, id);
      if (conflict) {
        throw new FolderOccupiedError(
          `Cannot save non-worktree task at "${data.path}": active task "${conflict.name}" already occupies this directory. Archive it first.`,
        );
      }
    }

    const linkedItemsJson = data.linkedItems ? JSON.stringify(data.linkedItems) : null;

    // Wrap read-min + insert in a transaction so concurrent creates don't race on sortOrder
    db.transaction((tx) => {
      let sortOrder = data.sortOrder;
      if (sortOrder === undefined && !data.id) {
        const minRow = tx
          .select({ min: sql<number | null>`MIN(${tasks.sortOrder})` })
          .from(tasks)
          .where(eq(tasks.projectId, data.projectId))
          .all();
        const currentMin = minRow[0]?.min ?? 0;
        sortOrder = (currentMin ?? 0) - 1;
      }

      tx.insert(tasks)
        .values({
          id,
          projectId: data.projectId,
          name: data.name,
          branch: data.branch,
          path: data.path,
          status: data.status ?? 'idle',
          useWorktree: data.useWorktree ?? true,
          permissionMode: data.permissionMode ?? 'default',
          model: data.model ?? 'default',
          branchCreatedByDash: data.branchCreatedByDash ?? false,
          linkedItems: linkedItemsJson,
          contextPrompt: data.contextPrompt ?? null,
          dashAccess: data.dashAccess ?? false,
          extraArgs: data.extraArgs ?? null,
          addDirs: addDirsJson(data.addDirs),
          effort: data.effort ?? null,
          agent: data.agent ?? null,
          env: envJson(data.env),
          denyInsteadOfPrompting: data.denyInsteadOfPrompting ?? false,
          protected: data.protected ?? false,
          parentTaskId: data.parentTaskId ?? null,
          sortOrder: sortOrder ?? 0,
          createdAt: now,
          updatedAt: now,
        })
        // The update set is INSERT-only for the deep config fields on purpose.
        // `useWorktree` is immutable after creation (no setter; updateTask
        // passes the existing value), and `contextPrompt` has a dedicated
        // setter (setTaskContextPrompt) precisely so a partial save like a
        // rename can't clobber it. Adding it here would null it out on every
        // update call that doesn't resend it (e.g. updateTask → rename wipes
        // the context prompt). Leave it out. Same for `dashAccess` (its setter is
        // setTaskDashAccess), `favorite` (setTaskFavorite), the launch options
        // (setTaskLaunchOptions) and `parentTaskId` (fixed at creation).
        .onConflictDoUpdate({
          target: tasks.id,
          set: {
            name: data.name,
            branch: data.branch,
            path: data.path,
            status: data.status ?? 'idle',
            permissionMode: data.permissionMode ?? 'default',
            model: data.model ?? 'default',
            linkedItems: linkedItemsJson,
            updatedAt: now,
          },
        })
        .run();
    });

    const rows = db.select().from(tasks).where(eq(tasks.id, id)).all();
    return this.mapTask(rows[0]!);
  }

  static getTask(id: string): Task | undefined {
    const db = getDb();
    const row = db.select().from(tasks).where(eq(tasks.id, id)).get();
    return row ? this.mapTask(row) : undefined;
  }

  static setTaskContextPrompt(id: string, prompt: string): void {
    const db = getDb();
    db.update(tasks)
      .set({ contextPrompt: prompt, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Replace a task's linked issues / work items (`tasks link`). */
  static setTaskLinkedItems(id: string, items: LinkedItem[]): void {
    const db = getDb();
    db.update(tasks)
      .set({ linkedItems: JSON.stringify(items), updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Turn a task's Dash access (dashctl, the control API) on or off. Kept
   *  separate from saveTask so partial saves can't flip it. */
  static setTaskDashAccess(id: string, enabled: boolean): void {
    const db = getDb();
    db.update(tasks)
      .set({ dashAccess: enabled, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Change a task's launch options (the keys given only). Kept separate
   *  from saveTask so partial saves can't reset them. */
  static setTaskLaunchOptions(id: string, patch: Partial<TaskLaunchOptions>): void {
    const set: Partial<typeof tasks.$inferInsert> = {};
    if (patch.extraArgs !== undefined) set.extraArgs = patch.extraArgs?.trim() || null;
    if (patch.addDirs !== undefined) set.addDirs = addDirsJson(patch.addDirs);
    if (patch.effort !== undefined) set.effort = patch.effort;
    if (patch.env !== undefined) set.env = envJson(patch.env);
    if (patch.denyInsteadOfPrompting !== undefined) {
      set.denyInsteadOfPrompting = patch.denyInsteadOfPrompting;
    }
    if (Object.keys(set).length === 0) return;
    const db = getDb();
    db.update(tasks)
      .set({ ...set, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Protect a task from agents archiving or deleting it, or not. Kept
   *  separate from saveTask so partial saves can't lift it. */
  static setTaskProtected(id: string, value: boolean): void {
    const db = getDb();
    db.update(tasks)
      .set({ protected: value, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Mark a task a favourite or not. Leaves `updatedAt` alone: pinning a
   *  task isn't activity, and the task list orders by recency. */
  static setTaskFavorite(id: string, favorite: boolean): void {
    const db = getDb();
    db.update(tasks).set({ favorite }).where(eq(tasks.id, id)).run();
  }

  /**
   * Record a worktree move (WorktreeMigrationService). `previousPath` keeps the
   * first pre-move location: a task moved twice still points at the oldest
   * transcript dir, and the intermediate one is a subdirectory of neither.
   */
  /**
   * Record the task's supervisor session after a dispatch, or clear the job
   * after `claude rm` (pass `jobId: null`; keep `sessionId` so the next
   * dispatch resumes the conversation). `sessionStoppedAt` is reset here and
   * set by markTaskSessionStopped.
   */
  static setTaskSession(
    id: string,
    session: { jobId: string | null; sessionId: string | null } | null,
  ): void {
    const db = getDb();
    db.update(tasks)
      .set({
        jobId: session?.jobId ?? null,
        sessionId: session?.sessionId ?? null,
        sessionStoppedAt: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(tasks.id, id))
      .run();
    if (session?.sessionId) this.noteTaskSession(id, session.sessionId);
  }

  /** Record that `sessionId` is one of the task's sessions (schema.taskSessions). */
  static noteTaskSession(taskId: string, sessionId: string): void {
    getDb().insert(taskSessions).values({ taskId, sessionId }).onConflictDoNothing().run();
  }

  /** Every session the task ran, as far as Dash saw them. */
  static getTaskSessionIds(taskId: string): string[] {
    return getDb()
      .select({ sessionId: taskSessions.sessionId })
      .from(taskSessions)
      .where(eq(taskSessions.taskId, taskId))
      .all()
      .map((row) => row.sessionId);
  }

  static markTaskSessionStopped(id: string): void {
    const db = getDb();
    db.update(tasks)
      .set({ sessionStoppedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /**
   * Every task (archived included) that has a supervisor job recorded.
   * `shelved`: the task is archived or its project is — its session sleeps
   * and Dash neither tracks nor rewrites hooks for it.
   */
  static getTasksWithSessions(): Array<Task & { shelved: boolean }> {
    const db = getDb();
    return db
      .select({ task: tasks, projectArchivedAt: projects.archivedAt })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(isNotNull(tasks.jobId))
      .all()
      .map((row) => ({
        ...this.mapTask(row.task),
        shelved: !!(row.task.archivedAt || row.projectArchivedAt),
      }));
  }

  /** Task whose recorded job id matches, if any. */
  static getTaskByJobId(jobId: string): Task | undefined {
    const db = getDb();
    const row = db.select().from(tasks).where(eq(tasks.jobId, jobId)).get();
    return row ? this.mapTask(row) : undefined;
  }

  static relocateTask(id: string, newPath: string, previousPath: string): Task {
    const db = getDb();
    const current = db.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!current) throw new Error(`Task ${id} not found`);
    db.update(tasks)
      .set({
        path: newPath,
        previousPath: current.previousPath ?? previousPath,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(tasks.id, id))
      .run();
    const row = db.select().from(tasks).where(eq(tasks.id, id)).get();
    return this.mapTask(row!);
  }

  static updateTaskTokenStats(
    id: string,
    stats: { totalTokens: number; totalCostUsd: number },
  ): void {
    const db = getDb();
    db.update(tasks)
      .set({
        totalTokens: stats.totalTokens,
        totalCostUsd: stats.totalCostUsd,
        tokensBackfilledAt: new Date().toISOString(),
      })
      .where(eq(tasks.id, id))
      .run();
  }

  static getProjectTokenStats(projectId: string): TokenStatsRollup {
    const db = getDb();
    const row = db
      .select({
        totalTokens: sql<number>`COALESCE(SUM(${tasks.totalTokens}), 0)`,
        totalCostUsd: sql<number>`COALESCE(SUM(${tasks.totalCostUsd}), 0)`,
        taskCount: sql<number>`COUNT(*)`,
      })
      .from(tasks)
      .where(eq(tasks.projectId, projectId))
      .get();
    return {
      totalTokens: row?.totalTokens ?? 0,
      totalCostUsd: row?.totalCostUsd ?? 0,
      taskCount: row?.taskCount ?? 0,
    };
  }

  static getGlobalTokenStats(): TokenStatsRollup {
    const db = getDb();
    const row = db
      .select({
        totalTokens: sql<number>`COALESCE(SUM(${tasks.totalTokens}), 0)`,
        totalCostUsd: sql<number>`COALESCE(SUM(${tasks.totalCostUsd}), 0)`,
        taskCount: sql<number>`COUNT(*)`,
      })
      .from(tasks)
      .get();
    return {
      totalTokens: row?.totalTokens ?? 0,
      totalCostUsd: row?.totalCostUsd ?? 0,
      taskCount: row?.taskCount ?? 0,
    };
  }

  static listTasksNeedingBackfill(): Array<{
    id: string;
    path: string;
    previousPath: string | null;
  }> {
    const db = getDb();
    return db
      .select({ id: tasks.id, path: tasks.path, previousPath: tasks.previousPath })
      .from(tasks)
      .where(isNull(tasks.tokensBackfilledAt))
      .all();
  }

  static deleteTask(id: string): void {
    const db = getDb();
    db.delete(tasks).where(eq(tasks.id, id)).run();
  }

  static archiveTask(id: string): void {
    const db = getDb();
    db.update(tasks)
      .set({ archivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  static reorderTasks(projectId: string, orderedTaskIds: string[]): void {
    const db = getDb();
    const now = new Date().toISOString();
    db.transaction((tx) => {
      orderedTaskIds.forEach((taskId, index) => {
        tx.update(tasks)
          .set({ sortOrder: index, updatedAt: now })
          .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)))
          .run();
      });
    });
  }

  static restoreTask(id: string): void {
    const db = getDb();
    const target = db.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!target) return;
    if (!target.useWorktree) {
      const conflict = this.findFolderOccupant(target.projectId, target.path, target.branch, id);
      if (conflict) {
        throw new FolderOccupiedError(
          `Cannot restore "${target.name}": active task "${conflict.name}" already occupies "${target.path}". Archive it first.`,
        );
      }
    }
    db.update(tasks)
      .set({ archivedAt: null, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  // ── Conversations ────────────────────────────────────────

  static getConversations(taskId: string): Conversation[] {
    const db = getDb();
    const rows = db.select().from(conversations).where(eq(conversations.taskId, taskId)).all();
    return rows.map(this.mapConversation);
  }

  static getOrCreateDefaultConversation(taskId: string): Conversation {
    const db = getDb();

    // Check if main conversation exists
    const existing = db.select().from(conversations).where(eq(conversations.taskId, taskId)).all();

    const main = existing.find((c) => c.isMain);
    if (main) return this.mapConversation(main);

    // Create default conversation
    const id = randomUUID();
    const now = new Date().toISOString();
    db.insert(conversations)
      .values({
        id,
        taskId,
        title: 'Main',
        isActive: true,
        isMain: true,
        displayOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const rows = db.select().from(conversations).where(eq(conversations.id, id)).all();
    return this.mapConversation(rows[0]!);
  }

  // ── Task ports ───────────────────────────────────────────

  static getTaskPorts(taskId: string): TaskPort[] {
    const db = getDb();
    const rows = db
      .select()
      .from(taskPorts)
      .where(eq(taskPorts.taskId, taskId))
      .orderBy(asc(taskPorts.label))
      .all();
    return rows.map(DatabaseService.mapTaskPort);
  }

  /**
   * Replace the full set of ports for a task in one transaction. We always
   * write the whole snapshot rather than diff-patching: the allocator's output
   * is the single source of truth, and a stale row left over from a previous
   * .dash/ports.json would break the env-var contract.
   */
  static setTaskPorts(
    taskId: string,
    assignments: Array<{
      label: string;
      envVar: string | null;
      defaultPort: number | null;
      hostPort: number;
      source: PortSource;
      runCommand: string | null;
      stopCommand: string | null;
      logsCommand: string | null;
      cwd: string | null;
    }>,
  ): TaskPort[] {
    const db = getDb();
    const now = new Date().toISOString();
    db.transaction((tx) => {
      tx.delete(taskPorts).where(eq(taskPorts.taskId, taskId)).run();
      if (assignments.length === 0) return;
      tx.insert(taskPorts)
        .values(
          assignments.map((a) => ({
            id: randomUUID(),
            taskId,
            label: a.label,
            envVar: a.envVar,
            defaultPort: a.defaultPort,
            hostPort: a.hostPort,
            source: a.source,
            runCommand: a.runCommand,
            stopCommand: a.stopCommand,
            logsCommand: a.logsCommand,
            cwd: a.cwd,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .run();
    });
    return DatabaseService.getTaskPorts(taskId);
  }

  static deleteTaskPorts(taskId: string): void {
    const db = getDb();
    db.delete(taskPorts).where(eq(taskPorts.taskId, taskId)).run();
  }

  /**
   * Host ports already claimed by other tasks. Used by the allocator's
   * collision-probe step so two worktrees never get the same host port.
   * Excludes archived tasks — once a task is archived, its port assignments
   * are no longer in service and should be freely re-issuable to others.
   */
  static getTakenHostPorts(excludeTaskId?: string): Set<number> {
    const db = getDb();
    const conditions = [isNull(tasks.archivedAt)];
    if (excludeTaskId) conditions.push(ne(tasks.id, excludeTaskId));
    const rows = db
      .select({ hostPort: taskPorts.hostPort })
      .from(taskPorts)
      .innerJoin(tasks, eq(taskPorts.taskId, tasks.id))
      .where(and(...conditions))
      .all();
    return new Set(rows.map((r) => r.hostPort));
  }

  /** Lookup the task by its worktree path. Used by ptyManager to merge port
   *  env vars into spawned PTYs without forcing the renderer to pass taskId. */
  static getTaskByPath(path: string): Task | undefined {
    const db = getDb();
    const row = db.select().from(tasks).where(eq(tasks.path, path)).get();
    return row ? DatabaseService.mapTask(row) : undefined;
  }

  /** Every task at `path`: one per worktree, or the tasks working in the
   *  project's own checkout, which share its path. */
  static getTasksByPath(path: string): Task[] {
    const db = getDb();
    return db.select().from(tasks).where(eq(tasks.path, path)).all().map(DatabaseService.mapTask);
  }

  /** Whether another task, archived or not, works in `task`'s folder: Claude
   *  Code keeps one transcript dir per folder, so theirs sit beside its own. */
  static sharesTranscriptDir(task: Pick<Task, 'id' | 'path'>): boolean {
    return this.getTasksByPath(task.path).some((t) => t.id !== task.id);
  }

  // ── Mappers ──────────────────────────────────────────────

  private static mapProject(row: typeof projects.$inferSelect): Project {
    return {
      id: row.id,
      name: row.name,
      path: row.path,
      isGitRepo: row.isGitRepo ?? true,
      gitRemote: row.gitRemote,
      gitBranch: row.gitBranch,
      baseRef: row.baseRef,
      archivedAt: row.archivedAt ?? null,
      createdAt: row.createdAt ?? '',
      updatedAt: row.updatedAt ?? '',
    };
  }

  private static mapTask(row: typeof tasks.$inferSelect): Task {
    let linkedItems: LinkedItem[] | null = null;
    if (row.linkedItems) {
      try {
        linkedItems = JSON.parse(row.linkedItems);
      } catch {
        // Corrupted JSON — ignore
      }
    }

    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      branch: row.branch,
      path: row.path,
      status: normalizeTaskStatus(row.status),
      useWorktree: row.useWorktree ?? true,
      permissionMode: normalizePermissionMode(row.permissionMode),
      model: normalizeModel(row.model),
      branchCreatedByDash: row.branchCreatedByDash ?? false,
      linkedItems,
      contextPrompt: row.contextPrompt ?? null,
      previousPath: row.previousPath ?? null,
      jobId: row.jobId ?? null,
      sessionId: row.sessionId ?? null,
      sessionStoppedAt: row.sessionStoppedAt ?? null,
      archivedAt: row.archivedAt,
      dashAccess: row.dashAccess ?? false,
      extraArgs: row.extraArgs ?? null,
      addDirs: parseAddDirs(row.addDirs),
      effort: isTaskEffort(row.effort) ? row.effort : null,
      agent: row.agent ?? null,
      env: parseEnv(row.env),
      denyInsteadOfPrompting: row.denyInsteadOfPrompting ?? false,
      parentTaskId: row.parentTaskId ?? null,
      favorite: row.favorite ?? false,
      protected: row.protected ?? false,
      sortOrder: row.sortOrder,
      totalTokens: row.totalTokens ?? 0,
      totalCostUsd: row.totalCostUsd ?? 0,
      tokensBackfilledAt: row.tokensBackfilledAt ?? null,
      createdAt: row.createdAt ?? '',
      updatedAt: row.updatedAt ?? '',
    };
  }

  private static mapTaskPort(row: typeof taskPorts.$inferSelect): TaskPort {
    return {
      id: row.id,
      taskId: row.taskId,
      label: row.label,
      envVar: row.envVar,
      defaultPort: row.defaultPort,
      hostPort: row.hostPort,
      source: row.source as PortSource,
      runCommand: row.runCommand,
      stopCommand: row.stopCommand,
      logsCommand: row.logsCommand,
      cwd: row.cwd,
      createdAt: row.createdAt ?? '',
      updatedAt: row.updatedAt ?? '',
    };
  }

  private static mapConversation(row: typeof conversations.$inferSelect): Conversation {
    return {
      id: row.id,
      taskId: row.taskId,
      title: row.title,
      isActive: row.isActive ?? false,
      isMain: row.isMain ?? false,
      displayOrder: row.displayOrder,
      createdAt: row.createdAt ?? '',
      updatedAt: row.updatedAt ?? '',
    };
  }
}
