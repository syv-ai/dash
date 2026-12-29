import { eq, desc, and, inArray, isNull, ne, or, asc, sql, isNotNull } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type Database from 'better-sqlite3';
import { openAppDatabase } from './appDatabase';
import { runMigrations, type MigrationPorts } from './migrate';
import { guardSharedMigration, type SharedMigration } from './migrationGuard';
import * as schema from './schema';
import {
  accounts,
  featureDismissals,
  appSettings,
  levelValues,
  projects,
  taskPorts,
  tasks,
  taskSessions,
} from './schema';
import { DEFAULT_ACCOUNT_ID, type Account } from '@shared/accounts';
import type { LeveledSetting, LevelScope } from '@shared/leveledSettings';
import { caught } from '@shared/caught';
import type {
  Project,
  ProjectInput,
  Task,
  StoredTask,
  LinkedItem,
  PermissionMode,
  TaskModel,
  TaskLaunchOptions,
  TaskPatch,
} from '@shared/types';
import type { TaskEnvChange } from '@shared/taskEnv';
import type { TaskTokenTotals, TokenStatsRollup } from '@shared/tokenStats';
import type { TaskPort, PortSource } from '@shared/ports';
import { isPermissionMode, TASK_MODELS } from '@shared/types';
import { FolderOccupiedError } from './FolderOccupiedError';
import { canShareFolder } from '@shared/folderSharing';
import { isOrchestratorProject, ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';
import { projectAtPath } from '@main/utils/projectPaths';
import { normalizeAddDirs } from '@shared/addDirs';
import { isTaskEffort } from '@shared/effort';
import { parseTabChoices, type TabChoices, type TabChoicesChange } from '@shared/sidebarTabs';
import {
  decodeTaskEnv,
  encodeTaskEnv,
  changeTaskEnv,
  sealTaskEnv,
  taskEnvStates,
} from './taskEnvColumn';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';
import { IpcError } from '@main/utils/errors';

/** `add_dirs` as stored: a JSON array, null for none. */
function addDirsJson(folders: readonly string[] | undefined): string | null {
  const list = normalizeAddDirs(folders);
  return list.length > 0 ? JSON.stringify(list) : null;
}

/** `add_dirs` as read: a broken value reads as none. */
function parseAddDirs(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? normalizeAddDirs(parsed.filter((f): f is string => typeof f === 'string'))
      : [];
  } catch (err) {
    caught('db.parseAddDirs', err);
    return [];
  }
}
import type { ProjectWatchPort } from './projectWatches';

function normalizePermissionMode(value: string | null | undefined): PermissionMode {
  return isPermissionMode(value) ? value : 'default';
}

function normalizeModel(value: string | null | undefined): TaskModel {
  return (TASK_MODELS as readonly string[]).includes(value ?? '')
    ? (value as TaskModel)
    : 'default';
}

function mapProject(row: typeof projects.$inferSelect): Project {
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

export type TaskRemoteControl = NonNullable<(typeof tasks.$inferSelect)['remoteControl']>;

const scopeId = (scope: LevelScope): string => (scope.scope === 'app' ? '' : scope.id);

/** The `level_values` rows of one place. */
const levelRow = (scope: LevelScope) =>
  and(eq(levelValues.scope, scope.scope), eq(levelValues.scopeId, scopeId(scope)));

/** How often a session had named each artifact when the person detached it, by address: named once more, it is back. */
type DetachedArtifacts = Readonly<Record<string, { sessionId: string | null; mentions: number }>>;

/** A `sidebar_tabs` column's choices; none for null or JSON that doesn't parse. */
function tabChoicesOf(json: string | null): TabChoices {
  try {
    return parseTabChoices(json && JSON.parse(json));
  } catch {
    return {};
  }
}

/** A task row as Dash shows it; `unreadableEnv` holds the vars a session
 *  start found it can't decrypt, per task (`readTaskEnv`). */
function mapTask(
  row: typeof tasks.$inferSelect,
  unreadableEnv: ReadonlyMap<string, ReadonlySet<string>>,
): StoredTask {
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
    useWorktree: row.useWorktree ?? true,
    permissionMode: normalizePermissionMode(row.permissionMode),
    model: normalizeModel(row.model),
    branchCreatedByDash: row.branchCreatedByDash ?? false,
    linkedItems,
    contextPrompt: row.contextPrompt ?? null,
    pendingPrompt: row.pendingPrompt ?? null,
    previousPath: row.previousPath ?? null,
    jobId: row.jobId ?? null,
    sessionId: row.sessionId ?? null,
    sessionHome: row.jobId || row.sessionId || row.copyOwed ? row.sessionHome : null,
    sessionStoppedAt: row.sessionStoppedAt ?? null,
    archivedAt: row.archivedAt,
    dashAccess: row.dashAccess ?? false,
    extraArgs: row.extraArgs ?? null,
    addDirs: parseAddDirs(row.addDirs),
    effort: isTaskEffort(row.effort) ? row.effort : null,
    agent: row.agent ?? null,
    env: taskEnvStates(row.env, unreadableEnv.get(row.id) ?? new Set()),
    denyInsteadOfPrompting: row.denyInsteadOfPrompting ?? false,
    parentTaskId: row.parentTaskId ?? null,
    createdByTaskId: row.createdByTaskId ?? null,
    favorite: row.favorite ?? false,
    protected: row.protected ?? false,
    sidebarTabs: tabChoicesOf(row.sidebarTabs),
    showConversation: row.showConversation ?? null,
    sortOrder: row.sortOrder,
    totalTokens: row.totalTokens ?? 0,
    totalCostUsd: row.totalCostUsd ?? 0,
    tokensBackfilledAt: row.tokensBackfilledAt ?? null,
    createdAt: row.createdAt ?? '',
    updatedAt: row.updatedAt ?? '',
  };
}

function mapTaskPort(row: typeof taskPorts.$inferSelect): TaskPort {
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

/** What `DatabaseService` is built on; each defaults to production. */
interface DatabaseServiceDeps {
  /** Opens the connection `initialize` migrates; the app's database file by default. */
  open?: () => Database.Database;
}

/** The connection `initialize` opened, and the watches it was handed. */
interface OpenDatabase {
  raw: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  watches: ProjectWatchPort;
}

/** One of a task's sessions, and where its hooks last said its transcript is. */
export type TaskSession = Pick<typeof taskSessions.$inferSelect, 'sessionId' | 'transcriptPath'>;

/** What is left of `earlier` without a session it counted. With no tokens left,
 *  a cost left over is only the session's at an older price. */
function without(earlier: TaskTokenTotals, session: TaskTokenTotals): TaskTokenTotals {
  const totalTokens = earlier.totalTokens - session.totalTokens;
  if (totalTokens <= 0) return { totalTokens: 0, totalCostUsd: 0 };
  return { totalTokens, totalCostUsd: Math.max(0, earlier.totalCostUsd - session.totalCostUsd) };
}

/** What a read of one session's transcripts gave. */
export interface SessionTokenRead extends TaskTokenTotals {
  /** False when some of the session's transcripts can't be read any more: the totals are a floor. */
  whole: boolean;
}

/** Where a task's transcripts are, and when the read behind its token total started. */
export type TokenStatsRead = Pick<
  typeof tasks.$inferSelect,
  'id' | 'path' | 'previousPath' | 'tokensBackfilledAt'
>;

/** A pending prompt and when it began to wait, always written together. */
const waitingFromNow = (prompt: string | null) => ({
  pendingPrompt: prompt,
  pendingPromptSince: prompt === null ? null : Date.now(),
});

/**
 * The app's SQLite database: projects, tasks, their ports and sessions, and
 * the env vars a session start found unreadable, which only this run knows.
 *
 * @internal exported for its tests; the app uses `databaseService`.
 */
export class DatabaseService {
  private connection: OpenDatabase | null = null;
  /** Per task, the env vars a session start couldn't decrypt; the task shows
   *  them as unreadable until its env is next set. A list read never decrypts. */
  private readonly unreadableEnv = new Map<string, Set<string>>();

  constructor(private readonly deps: DatabaseServiceDeps = {}) {}

  /**
   * Open the database and migrate it; `watches` follow the project list from here on.
   * With `shared`, the database is another build's too: `guardSharedMigration`
   * goes first. A start either stops leaves the database closed.
   */
  initialize({
    watches,
    shared,
    ...migration
  }: MigrationPorts & { watches: ProjectWatchPort; shared?: SharedMigration }): void {
    if (this.connection) return;
    const raw = (this.deps.open ?? openAppDatabase)();
    try {
      if (shared) guardSharedMigration(raw, shared, migration);
      runMigrations(migration, raw);
    } catch (err) {
      // Closed before the failure is reported: an open handle keeps Windows
      // from replacing or removing the file, and SQLite from folding its WAL back in.
      raw.close();
      throw err;
    }
    this.connection = { raw, db: drizzle(raw, { schema }), watches };
  }

  /** The open connection, for the repos that keep their own tables. */
  sqlite(): Database.Database {
    return this.opened().raw;
  }

  /** Close the connection and forget what this run learned. Quit leaves it to the process's
   *  exit; a repo built over this connection keeps it, so nothing reads through one after a reopen. */
  close(): void {
    if (!this.connection) return;
    this.connection.raw.close();
    this.connection = null;
    this.unreadableEnv.clear();
  }

  private opened(): OpenDatabase {
    if (!this.connection) {
      throw new Error('Database not initialized. Call databaseService.initialize() first.');
    }
    return this.connection;
  }

  private db(): BetterSQLite3Database<typeof schema> {
    return this.opened().db;
  }

  // ── Projects ─────────────────────────────────────────────

  /**
   * The projects the person added, archived ones too: every project but the
   * orchestrator's built-in one, which is left out here so that no list shows
   * it, no git or ports watcher follows its folder, no count includes it and adding a
   * project by path never finds it. A by-id or by-path read (`getProject`,
   * `getProjectAt`) still finds it.
   */
  getListedProjects(): Project[] {
    const db = this.db();
    const rows = db.select().from(projects).where(ne(projects.id, ORCHESTRATOR_PROJECT_ID)).all();
    return rows.map(mapProject);
  }

  /**
   * Every project, the built-in one too: for what follows each folder Claude
   * Code keeps memory for, the orchestrator's included. No list reads it.
   */
  getAllProjects(): Project[] {
    return this.db().select().from(projects).all().map(mapProject);
  }

  /** Any project by id, the built-in one too. */
  getProject(id: string): Project | undefined {
    const row = this.db().select().from(projects).where(eq(projects.id, id)).get();
    return row ? mapProject(row) : undefined;
  }

  /** The project whose folder is exactly `path`, the built-in one too. */
  getProjectAt(path: string): Project | undefined {
    const row = this.db().select().from(projects).where(eq(projects.path, path)).get();
    return row ? mapProject(row) : undefined;
  }

  /**
   * Add a project, or update one by `id`: a field left out keeps what is
   * stored (or its default on add), and a `null` clears it. An `id` with no
   * project yet adds one, which needs its name and path. Refuses a project in
   * the orchestrator's folder, which is Dash's own.
   */
  saveProject(data: ProjectInput): Project {
    const builtIn = isOrchestratorProject(data.id ?? '')
      ? undefined
      : this.getProject(ORCHESTRATOR_PROJECT_ID);
    if (builtIn && data.path !== undefined && projectAtPath([builtIn], data.path, () => null)) {
      throw new IpcError(`${data.path} is Dash's own folder, not one for a project`, 'VALIDATION');
    }
    const db = this.db();
    const id = data.id || randomUUID();
    const now = new Date().toISOString();
    const stored = data.id !== undefined && this.getProject(data.id) !== undefined;

    if (stored) {
      db.update(projects)
        .set({
          // Drizzle leaves an `undefined` out of the SET, so a field not given keeps its value.
          name: data.name,
          path: data.path,
          isGitRepo: data.isGitRepo,
          gitRemote: data.gitRemote,
          gitBranch: data.gitBranch,
          baseRef: data.baseRef,
          updatedAt: now,
        })
        .where(eq(projects.id, id))
        .run();
    } else {
      if (data.name === undefined || data.path === undefined) {
        throw new IpcError(`No project ${id} to update`, 'NOT_FOUND');
      }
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
        .run();
    }

    const rows = db.select().from(projects).where(eq(projects.id, id)).all();
    // Every way a project is added or moved comes through here: keep its memory watched.
    this.opened().watches.syncMemoryWatches(this.getAllProjects());
    this.opened().watches.syncGitPresenceWatches(this.getListedProjects());
    return mapProject(rows[0]!);
  }

  deleteProject(id: string): void {
    const db = this.db();
    for (const row of db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.projectId, id))
      .all()) {
      this.unreadableEnv.delete(row.id);
    }
    db.transaction((tx) => {
      const under = tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, id));
      tx.delete(levelValues)
        .where(
          or(
            and(eq(levelValues.scope, 'project'), eq(levelValues.scopeId, id)),
            and(eq(levelValues.scope, 'task'), inArray(levelValues.scopeId, under)),
          ),
        )
        .run();
      tx.delete(projects).where(eq(projects.id, id)).run();
    });
    this.opened().watches.syncMemoryWatches(this.getAllProjects());
    this.opened().watches.syncGitPresenceWatches(this.getListedProjects());
  }

  setProjectArchived(id: string, archived: boolean): void {
    const db = this.db();
    const now = new Date().toISOString();
    db.update(projects)
      .set({ archivedAt: archived ? now : null, updatedAt: now })
      .where(eq(projects.id, id))
      .run();
    this.opened().watches.syncGitPresenceWatches(this.getListedProjects());
  }

  /** When the project's memory was last seen (epoch ms); null for an unknown project. */
  getMemorySeenAt(id: string): number | null {
    const db = this.db();
    const row = db
      .select({ at: projects.memorySeenAt })
      .from(projects)
      .where(eq(projects.id, id))
      .get();
    return row?.at ?? null;
  }

  setMemorySeenAt(id: string, at: number): void {
    const db = this.db();
    db.update(projects).set({ memorySeenAt: at }).where(eq(projects.id, id)).run();
  }

  /** True when the task is archived or belongs to an archived project. */
  isTaskShelved(task: Task): boolean {
    if (task.archivedAt) return true;
    const db = this.db();
    const row = db
      .select({ archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, task.projectId))
      .get();
    return !!row?.archivedAt;
  }

  /** The user picked "Never for this project"; wizard:requestStart short-circuits on it. */
  isFeatureDismissed(projectId: string, featureId: string): boolean {
    const db = this.db();
    const row = db
      .select({ at: featureDismissals.dismissedAt })
      .from(featureDismissals)
      .where(
        and(eq(featureDismissals.projectId, projectId), eq(featureDismissals.featureId, featureId)),
      )
      .get();
    return Boolean(row);
  }

  markFeatureDismissed(projectId: string, featureId: string): void {
    const db = this.db();
    db.insert(featureDismissals)
      .values({ projectId, featureId, dismissedAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();
  }

  // ── Tasks ────────────────────────────────────────────────

  getTasks(projectId: string): StoredTask[] {
    const db = this.db();
    const rows = db
      .select()
      .from(tasks)
      .where(eq(tasks.projectId, projectId))
      .orderBy(asc(tasks.sortOrder), desc(tasks.createdAt))
      .all();
    return rows.map((row) => mapTask(row, this.unreadableEnv));
  }

  /**
   * The active in-place task `branch` can't share `path` with (folderSharing), or
   * null. The load-bearing check: create, save and restore come here; TaskModal's
   * gating is best-effort.
   */
  findFolderOccupant(
    projectId: string,
    path: string,
    branch: string,
    excludeId?: string,
  ): { id: string; name: string } | null {
    const db = this.db();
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

  /** Insert a new task; a change to one goes through updateTask. */
  saveTask(
    data: Partial<Omit<Task, 'env'>> & {
      projectId: string;
      name: string;
      branch: string;
      path: string;
      /** Plain values: stored as `tasks.env` keeps them (taskEnvColumn). */
      env?: Record<string, string>;
    },
  ): StoredTask {
    if (data.env && Object.keys(data.env).length > 0) this.assertTaskEnvWritable();
    const db = this.db();
    const id = data.id || randomUUID();
    const now = new Date().toISOString();

    if (data.useWorktree === false) {
      const conflict = this.findFolderOccupant(data.projectId, data.path, data.branch);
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
      if (sortOrder === undefined) {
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
          env: encodeTaskEnv(data.env),
          denyInsteadOfPrompting: data.denyInsteadOfPrompting ?? false,
          protected: data.protected ?? false,
          parentTaskId: data.parentTaskId ?? null,
          createdByTaskId: data.createdByTaskId ?? null,
          sortOrder: sortOrder ?? 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      if (data.parentTaskId) this.putAtTopLevel(data.parentTaskId);
    });

    const rows = db.select().from(tasks).where(eq(tasks.id, id)).all();
    return mapTask(rows[0]!, this.unreadableEnv);
  }

  /**
   * Point a task at the folder its old one moved to (Dash's own folder, once
   * its data folder moved). The old one becomes `previousPath`, where its
   * session's job and transcripts are still found.
   */
  moveTaskFolder(id: string, folder: string): void {
    const task = this.getTask(id);
    if (!task || task.path === folder) return;
    this.db()
      .update(tasks)
      .set({ path: folder, previousPath: task.path, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  getTask(id: string): StoredTask | undefined {
    const db = this.db();
    const row = db.select().from(tasks).where(eq(tasks.id, id)).get();
    return row ? mapTask(row, this.unreadableEnv) : undefined;
  }

  /** Where it sits in the sidebar is no change to the task, so `updatedAt` stays. */
  private setTaskParent(id: string, parentTaskId: string | null): void {
    this.db().update(tasks).set({ parentTaskId }).where(eq(tasks.id, id)).run();
    if (!parentTaskId) return;
    this.putAtTopLevel(parentTaskId);
    // Archived tasks keep their link to it: restored, they would answer to a main
    // task they don't show under.
    this.db().update(tasks).set({ parentTaskId: null }).where(eq(tasks.parentTaskId, id)).run();
  }

  /** Take `id` out from under a main task. A task that becomes one loses the link
   *  it kept to an archived task this way, which else, restored, would put one
   *  main task under another. */
  private putAtTopLevel(id: string): void {
    this.db()
      .update(tasks)
      .set({ parentTaskId: null })
      .where(and(eq(tasks.id, id), isNotNull(tasks.parentTaskId)))
      .run();
  }

  setTaskContextPrompt(id: string, prompt: string): void {
    const db = this.db();
    db.update(tasks)
      .set({ contextPrompt: prompt, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Replace a task's linked issues / work items (`tasks link`). */
  setTaskLinkedItems(id: string, items: LinkedItem[]): void {
    const db = this.db();
    db.update(tasks)
      .set({ linkedItems: JSON.stringify(items), updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** The artifacts taken off a task's conversation. */
  getDetachedArtifacts(id: string): DetachedArtifacts {
    const row = this.db()
      .select({ json: tasks.detachedArtifacts })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.json ? (JSON.parse(row.json) as DetachedArtifacts) : {};
  }

  /** How its conversation looks is no change to the task, so `updatedAt` stays. */
  setDetachedArtifacts(id: string, detached: DetachedArtifacts): void {
    this.db()
      .update(tasks)
      .set({ detachedArtifacts: JSON.stringify(detached) })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Apply the keys a patch gives, all or none. */
  updateTask(id: string, patch: TaskPatch): void {
    // The setters write through the service's one connection, the transaction's. Launch
    // options go last: they can refuse (an env write), and they update the
    // in-memory unreadable marks once their row is written.
    this.db().transaction(() => {
      const settings: Partial<typeof tasks.$inferInsert> = {};
      if (patch.name !== undefined) settings.name = patch.name;
      if (patch.permissionMode !== undefined) settings.permissionMode = patch.permissionMode;
      if (patch.model !== undefined) settings.model = patch.model;
      if (patch.showConversation !== undefined) settings.showConversation = patch.showConversation;
      if (Object.keys(settings).length > 0) {
        this.db()
          .update(tasks)
          .set({ ...settings, updatedAt: new Date().toISOString() })
          .where(eq(tasks.id, id))
          .run();
      }
      if (patch.favorite !== undefined) this.setTaskFavorite(id, patch.favorite);
      if (patch.protected !== undefined) this.setTaskProtected(id, patch.protected);
      if (patch.dashAccess !== undefined) this.setTaskDashAccess(id, patch.dashAccess);
      if (patch.parentTaskId !== undefined) this.setTaskParent(id, patch.parentTaskId);
      if (patch.sidebarTabs !== undefined) this.setTaskSidebarTabs(id, patch.sidebarTabs);
      if (patch.launchOptions) this.setTaskLaunchOptions(id, patch.launchOptions);
    });
  }

  /** How its sidebar looks is no change to the task, so `updatedAt` stays. */
  private setTaskSidebarTabs(id: string, change: TabChoicesChange): void {
    const kept = parseTabChoices({ ...this.getTask(id)?.sidebarTabs, ...change });
    const sidebarTabs = Object.keys(kept).length > 0 ? JSON.stringify(kept) : null;
    this.db().update(tasks).set({ sidebarTabs }).where(eq(tasks.id, id)).run();
  }

  /** Turn a task's Dash access (dashctl, the control API) on or off. */
  private setTaskDashAccess(id: string, enabled: boolean): void {
    const db = this.db();
    db.update(tasks)
      .set({ dashAccess: enabled, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Change a task's launch options (the keys given only). */
  private setTaskLaunchOptions(id: string, patch: Partial<TaskLaunchOptions>): void {
    const set: Partial<typeof tasks.$inferInsert> = {};
    if (patch.extraArgs !== undefined) set.extraArgs = patch.extraArgs?.trim() || null;
    if (patch.addDirs !== undefined) set.addDirs = addDirsJson(patch.addDirs);
    if (patch.effort !== undefined) set.effort = patch.effort;
    if (patch.env !== undefined) {
      this.assertTaskEnvWritable();
      set.env = changeTaskEnv(this.taskEnvColumn(id), patch.env);
    }
    if (patch.denyInsteadOfPrompting !== undefined) {
      set.denyInsteadOfPrompting = patch.denyInsteadOfPrompting;
    }
    if (Object.keys(set).length === 0) return;
    const db = this.db();
    db.update(tasks)
      .set({ ...set, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
    if (patch.env !== undefined) this.keepUnreadableMarks(id, patch.env);
  }

  /** Refuses a task env write on a run that mustn't write secrets: what it
   *  encrypted the installed app couldn't read (secretsWritable). */
  assertTaskEnvWritable(): void {
    if (secretsWritable()) return;
    throw new IpcError(
      "A dev run on the installed app's data can't change task environment variables. Change them in the installed Dash.",
      'VALIDATION',
    );
  }

  /** After an env change, the unreadable marks of the vars it kept as they
   *  were; one it set or removed is no longer unreadable. */
  private keepUnreadableMarks(id: string, change: TaskEnvChange): void {
    const marks = this.unreadableEnv.get(id);
    if (!marks) return;
    for (const key of marks) if (change[key] !== null) marks.delete(key);
    if (marks.size === 0) this.unreadableEnv.delete(id);
  }

  private taskEnvColumn(id: string): string | null {
    return (
      this.db().select({ env: tasks.env }).from(tasks).where(eq(tasks.id, id)).get()?.env ?? null
    );
  }

  /** The env a task's session starts with, and the vars whose value this build
   *  can't read (encrypted under another keychain), noted for the task's view:
   *  main only, never sent to the renderer. */
  readTaskEnv(id: string): { env: Record<string, string>; unreadable: string[] } {
    const read = decodeTaskEnv(this.taskEnvColumn(id));
    if (read.unreadable.length > 0) this.unreadableEnv.set(id, new Set(read.unreadable));
    else this.unreadableEnv.delete(id);
    return read;
  }

  /**
   * Encrypts the env values kept in plain text (from before env encryption, or
   * from a run without a keychain) once there is a keychain. Run at boot, after
   * `app` is ready. Never fatal, per task too: a denied keychain prompt leaves
   * that row as it is, still readable, and Dash boots. `skip`: a run that must not
   * rewrite this data (a dev run on the installed app's).
   */
  sealPlainTaskEnvs({ skip }: { skip: boolean }): void {
    if (skip) return;
    try {
      if (!keychainAvailable()) return;
      const db = this.db();
      const rows = db
        .select({ id: tasks.id, env: tasks.env })
        .from(tasks)
        .where(isNotNull(tasks.env))
        .all();
      for (const row of rows) {
        try {
          const sealed = sealTaskEnv(row.env);
          if (sealed !== null) {
            db.update(tasks).set({ env: sealed }).where(eq(tasks.id, row.id)).run();
          }
        } catch (err) {
          caught('db.sealTaskEnv', err, `task ${row.id}'s env was not encrypted`);
        }
      }
    } catch (err) {
      caught('db.sealTaskEnvs', err, "the tasks' env was not encrypted");
    }
  }

  /** Protect a task from agents archiving or deleting it, or not. */
  private setTaskProtected(id: string, value: boolean): void {
    const db = this.db();
    db.update(tasks)
      .set({ protected: value, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Mark a task a favourite or not. Leaves `updatedAt` alone: pinning a
   *  task isn't activity, and the task list orders by recency. */
  private setTaskFavorite(id: string, favorite: boolean): void {
    const db = this.db();
    db.update(tasks).set({ favorite }).where(eq(tasks.id, id)).run();
  }

  /** Every Claude account, the default first, then as they were added. Ask claude's `accountsService`. */
  getAccounts(): Account[] {
    return this.db()
      .select()
      .from(accounts)
      .orderBy(sql`rowid`)
      .all();
  }

  /** Add an account and, with `firstName`, name the default one: both or neither. */
  addAccount(account: Account, { firstName }: { firstName?: string } = {}): void {
    // The rename writes through the service's one connection, the transaction's.
    this.db().transaction(() => {
      this.db().insert(accounts).values(account).run();
      if (firstName !== undefined) this.renameAccount(DEFAULT_ACCOUNT_ID, firstName);
    });
  }

  renameAccount(id: string, name: string): void {
    this.db().update(accounts).set({ name }).where(eq(accounts.id, id)).run();
  }

  deleteAccount(id: string): void {
    this.db().delete(accounts).where(eq(accounts.id, id)).run();
  }

  /** What `scope` itself sets for `key`; null when it inherits. */
  getLevelValue(key: LeveledSetting, scope: LevelScope): string | null {
    const row = this.db()
      .select({ value: levelValues.value })
      .from(levelValues)
      .where(and(levelRow(scope), eq(levelValues.key, key)))
      .get();
    return row?.value ?? null;
  }

  /** Null: `scope` inherits again. */
  setLevelValue(key: LeveledSetting, scope: LevelScope, value: string | null): void {
    const db = this.db();
    if (value === null) {
      db.delete(levelValues)
        .where(and(levelRow(scope), eq(levelValues.key, key)))
        .run();
      return;
    }
    db.insert(levelValues)
      .values({ scope: scope.scope, scopeId: scopeId(scope), key, value })
      .onConflictDoUpdate({
        target: [levelValues.scope, levelValues.scopeId, levelValues.key],
        set: { value },
      })
      .run();
  }

  /** The app's settings as stored (`services/settings`), by key. */
  getAppSettings(): Map<string, string> {
    const rows = this.db().select().from(appSettings).all();
    return new Map(rows.map(({ key, value }) => [key, value]));
  }

  /** Store each, or none where one fails. */
  setAppSettings(values: Readonly<Record<string, string>>): void {
    this.db().transaction((tx) => {
      for (const [key, value] of Object.entries(values)) {
        tx.insert(appSettings)
          .values({ key, value })
          .onConflictDoUpdate({ target: appSettings.key, set: { value } })
          .run();
      }
    });
  }

  /** Every place that sets `key` to `value` itself. */
  getLevelsSetTo(key: LeveledSetting, value: string): LevelScope[] {
    return this.db()
      .select({ scope: levelValues.scope, id: levelValues.scopeId })
      .from(levelValues)
      .where(and(eq(levelValues.key, key), eq(levelValues.value, value)))
      .all()
      .map(({ scope, id }) => (scope === 'app' ? { scope } : { scope, id }));
  }

  /** The prompt the task's next dispatch submits, kept until `setTaskSession` says it was sent; null for none. */
  setPendingPrompt(id: string, prompt: string | null): void {
    this.db().update(tasks).set(waitingFromNow(prompt)).where(eq(tasks.id, id)).run();
  }

  /** When the pending prompt began to wait (epoch ms); null for none, or one that doesn't say. */
  getPendingPromptSince(id: string): number | null {
    const row = this.db()
      .select({ since: tasks.pendingPromptSince })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.since ?? null;
  }

  getPendingPrompt(id: string): string | null {
    const row = this.db()
      .select({ pendingPrompt: tasks.pendingPrompt })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.pendingPrompt ?? null;
  }

  /** Have the task's conversation begin as a copy of `from`'s, in the account that one is in; null for no copy after all. */
  setForkedFrom(id: string, from: { sessionId: string; home: string } | null): void {
    this.db()
      .update(tasks)
      .set({
        forkedFrom: from?.sessionId ?? null,
        copyOwed: from !== null,
        ...(from && { sessionHome: from.home }),
      })
      .where(eq(tasks.id, id))
      .run();
  }

  /** The task has the copy: from here on its conversation is its own. */
  settleCopy(id: string): void {
    this.db().update(tasks).set({ copyOwed: false }).where(eq(tasks.id, id)).run();
  }

  /** The session the task is still to get a copy of; ask session's `owedCopy`, which settles it. */
  getOwedCopy(id: string): string | null {
    const row = this.db()
      .select({ forkedFrom: tasks.forkedFrom })
      .from(tasks)
      .where(and(eq(tasks.id, id), eq(tasks.copyOwed, true)))
      .get();
    return row?.forkedFrom ?? null;
  }

  /** The tasks, archived ones too, still to get a copy of `sessionId`; ask session's `owedCopy` of each, as above. */
  getTasksOwedCopyOf(sessionId: string): { id: string; name: string }[] {
    return this.db()
      .select({ id: tasks.id, name: tasks.name })
      .from(tasks)
      .where(and(eq(tasks.forkedFrom, sessionId), eq(tasks.copyOwed, true)))
      .all();
  }

  /** The session the task's conversation began, or is to begin, as a copy of. */
  getForkedFrom(id: string): string | null {
    const row = this.db()
      .select({ forkedFrom: tasks.forkedFrom })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.forkedFrom ?? null;
  }

  /** After a dispatch, or after `claude rm` with `jobId: null` (keep `sessionId` so
   *  the next dispatch resumes). Resets `sessionStoppedAt` (markTaskSessionStopped sets it).
   *  `home`: the account a new job is in; left out, that stays as it was.
   *  `promptSent`: the session took the pending prompt, forgotten in the same write.
   *  `pendingPrompt`: one that waits again, as the job that goes hadn't read it.
   *  True when the session is new to the task (noteTaskSession): call it
   *  through session's `setTaskSession`, which has the token total read then. */
  setTaskSession(
    id: string,
    session: {
      jobId: string | null;
      sessionId: string | null;
      home?: string;
      promptSent?: boolean;
      pendingPrompt?: string;
    } | null,
  ): boolean {
    const db = this.db();
    db.update(tasks)
      .set({
        jobId: session?.jobId ?? null,
        sessionId: session?.sessionId ?? null,
        sessionStoppedAt: null,
        ...(session?.home && { sessionHome: session.home }),
        ...(session?.promptSent && waitingFromNow(null)),
        ...(session?.pendingPrompt !== undefined && waitingFromNow(session.pendingPrompt)),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(tasks.id, id))
      .run();
    return session?.sessionId ? this.noteTaskSession(id, session.sessionId) : false;
  }

  /** The task's job went on in another session: that alone, as it runs or sleeps on.
   *  True as for setTaskSession, and called through session's `followSession`. */
  setTaskSessionId(id: string, sessionId: string): boolean {
    this.db().update(tasks).set({ sessionId }).where(eq(tasks.id, id)).run();
    return this.noteTaskSession(id, sessionId);
  }

  /**
   * Say, in one write, which transcript is the task's conversation, in the
   * account `home`, and which is the `spare` one, to be deleted. `account`: the
   * task's own choice of one as well; left out, that stays. For a task without a job.
   */
  placeConversation(
    id: string,
    at: {
      home: string;
      sessionId: string;
      transcript: string;
      spare: string;
      account?: string | null;
    },
  ): void {
    this.db().transaction((tx) => {
      tx.update(tasks)
        .set({
          sessionHome: at.home,
          sessionId: at.sessionId,
          spareTranscript: at.spare,
          spareStays: false,
        })
        .where(eq(tasks.id, id))
        .run();
      this.noteTaskSession(id, at.sessionId, at.transcript);
      if (at.account !== undefined) {
        this.setLevelValue('account', { scope: 'task', id }, at.account);
      }
    });
  }

  /** The copy of the task's transcript a move has yet to delete; null for none. */
  getSpareTranscript(id: string): string | null {
    const row = this.db()
      .select({ spare: tasks.spareTranscript })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.spare ?? null;
  }

  /** Whether that copy stays, as there is more in it than in the conversation. */
  doesSpareStay(id: string): boolean {
    const row = this.db()
      .select({ stays: tasks.spareStays })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.stays ?? false;
  }

  setSpareStays(id: string): void {
    this.db().update(tasks).set({ spareStays: true }).where(eq(tasks.id, id)).run();
  }

  /** That copy is gone. */
  forgetSpareTranscript(id: string): void {
    this.db()
      .update(tasks)
      .set({ spareTranscript: null, spareStays: false })
      .where(eq(tasks.id, id))
      .run();
  }

  /**
   * Record that `sessionId` is one of the task's sessions (schema.taskSessions),
   * and where its transcript is when the caller knows; a path already
   * recorded stays when it doesn't. A task that is gone gets none. True when
   * that is news: the task's token total was read without that transcript, so
   * its stamp goes too.
   */
  noteTaskSession(taskId: string, sessionId: string, transcriptPath?: string): boolean {
    return this.db().transaction((tx) => {
      const known = tx
        .select({ transcriptPath: taskSessions.transcriptPath })
        .from(taskSessions)
        .where(and(eq(taskSessions.taskId, taskId), eq(taskSessions.sessionId, sessionId)))
        .get();
      if (known && (transcriptPath === undefined || known.transcriptPath === transcriptPath)) {
        return false;
      }
      // A deleted task's session can still send a hook.
      if (!tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId)).get()) return false;
      tx.insert(taskSessions)
        .values({ taskId, sessionId, transcriptPath: transcriptPath ?? null })
        .onConflictDoUpdate({
          target: [taskSessions.taskId, taskSessions.sessionId],
          set: { transcriptPath: transcriptPath ?? null },
        })
        .run();
      tx.update(tasks).set({ tokensBackfilledAt: null }).where(eq(tasks.id, taskId)).run();
      return true;
    });
  }

  /** Every session the task ran, as far as Dash saw them. */
  getTaskSessions(taskId: string): TaskSession[] {
    return this.db()
      .select({ sessionId: taskSessions.sessionId, transcriptPath: taskSessions.transcriptPath })
      .from(taskSessions)
      .where(eq(taskSessions.taskId, taskId))
      .all();
  }

  /** The tokens a session of the task spent, as last read: 0 for one not recorded yet, null when that isn't known. */
  getSessionTokens(taskId: string, sessionId: string): number | null {
    const row = this.db()
      .select({ totalTokens: taskSessions.totalTokens })
      .from(taskSessions)
      .where(and(eq(taskSessions.taskId, taskId), eq(taskSessions.sessionId, sessionId)))
      .get();
    return row ? row.totalTokens : 0;
  }

  /** The task whose session it is, as far as Dash saw it; null for none, or one since deleted. */
  getTaskOfSession(sessionId: string): string | null {
    const row = this.db()
      .select({ taskId: taskSessions.taskId })
      .from(taskSessions)
      .where(eq(taskSessions.sessionId, sessionId))
      .get();
    return row?.taskId ?? null;
  }

  /** Record that the task's job started on generation `generation` of its settings file. */
  setTaskSettingsGeneration(id: string, generation: number): void {
    this.db().update(tasks).set({ settingsGeneration: generation }).where(eq(tasks.id, id)).run();
  }

  /** The generation its job started on, as last recorded; 0 for none. */
  getTaskSettingsGeneration(id: string): number {
    const row = this.db()
      .select({ generation: tasks.settingsGeneration })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.generation ?? 0;
  }

  /** Whether the person wants Remote Control on for the task (schema.tasks); null for never. */
  getTaskRemoteControl(id: string): TaskRemoteControl | null {
    const row = this.db()
      .select({ remoteControl: tasks.remoteControl })
      .from(tasks)
      .where(eq(tasks.id, id))
      .get();
    return row?.remoteControl ?? null;
  }

  /** Every task that has one, by id. */
  getRemoteControlChoices(): Map<string, TaskRemoteControl> {
    const rows = this.db()
      .select({ id: tasks.id, remoteControl: tasks.remoteControl })
      .from(tasks)
      .where(isNotNull(tasks.remoteControl))
      .all();
    return new Map(rows.map((row) => [row.id, row.remoteControl!]));
  }

  setTaskRemoteControl(id: string, remoteControl: TaskRemoteControl): void {
    this.db().update(tasks).set({ remoteControl }).where(eq(tasks.id, id)).run();
  }

  markTaskSessionStopped(id: string): void {
    const db = this.db();
    db.update(tasks)
      .set({ sessionStoppedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  /** Every task (archived included) with a supervisor job. `shelved`: archived, or its
   *  project is; its session sleeps and Dash doesn't track it. */
  getTasksWithSessions(): Array<StoredTask & { shelved: boolean; settingsGeneration: number }> {
    const db = this.db();
    return db
      .select({ task: tasks, projectArchivedAt: projects.archivedAt })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(isNotNull(tasks.jobId))
      .all()
      .map((row) => ({
        ...mapTask(row.task, this.unreadableEnv),
        shelved: !!(row.task.archivedAt || row.projectArchivedAt),
        settingsGeneration: row.task.settingsGeneration,
      }));
  }

  /**
   * Store what a read of the task's transcripts gave, by session, and return
   * the task's new total; null when the task is gone. A session `reads` leaves
   * out keeps its totals, and one read in part only goes up. `readAt`: when
   * the read started; null keeps the stamp there is, for a read that didn't
   * see every transcript there is.
   */
  recordTokenRead(
    taskId: string,
    reads: ReadonlyMap<string, SessionTokenRead>,
    readAt: Date | null,
  ): TaskTokenTotals | null {
    return this.db().transaction((tx) => {
      const task = tx
        .select({ totalTokens: tasks.earlierTokens, totalCostUsd: tasks.earlierCostUsd })
        .from(tasks)
        .where(eq(tasks.id, taskId))
        .get();
      if (!task) return null;
      const sessions = tx
        .select({
          sessionId: taskSessions.sessionId,
          totalTokens: taskSessions.totalTokens,
          totalCostUsd: taskSessions.totalCostUsd,
        })
        .from(taskSessions)
        .where(eq(taskSessions.taskId, taskId))
        .all();
      let earlier: TaskTokenTotals = task;
      const counted: TaskTokenTotals[] = [];
      for (const { sessionId, totalTokens, totalCostUsd } of sessions) {
        const stored =
          totalTokens === null ? null : { totalTokens, totalCostUsd: totalCostUsd ?? 0 };
        const read = reads.get(sessionId);
        if (!read || (stored && !read.whole && read.totalTokens <= stored.totalTokens)) {
          if (stored) counted.push(stored);
          continue;
        }
        if (!stored) earlier = without(earlier, read);
        counted.push(read);
        tx.update(taskSessions)
          .set({ totalTokens: read.totalTokens, totalCostUsd: read.totalCostUsd })
          .where(and(eq(taskSessions.taskId, taskId), eq(taskSessions.sessionId, sessionId)))
          .run();
      }
      const total = { ...earlier };
      for (const session of counted) {
        total.totalTokens += session.totalTokens;
        total.totalCostUsd += session.totalCostUsd;
      }
      tx.update(tasks)
        .set({
          ...total,
          earlierTokens: earlier.totalTokens,
          earlierCostUsd: earlier.totalCostUsd,
          ...(readAt && { tokensBackfilledAt: readAt.toISOString() }),
        })
        .where(eq(tasks.id, taskId))
        .run();
      return total;
    });
  }

  getGlobalTokenStats(): TokenStatsRollup {
    const db = this.db();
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

  /** Every task, archived ones too, with when its token total was last read. */
  listTokenStatsReads(): TokenStatsRead[] {
    return this.db()
      .select({
        id: tasks.id,
        path: tasks.path,
        previousPath: tasks.previousPath,
        tokensBackfilledAt: tasks.tokensBackfilledAt,
      })
      .from(tasks)
      .all();
  }

  deleteTask(id: string): void {
    this.db().transaction((tx) => {
      tx.update(tasks).set({ parentTaskId: null }).where(eq(tasks.parentTaskId, id)).run();
      tx.delete(levelValues)
        .where(levelRow({ scope: 'task', id }))
        .run();
      tx.delete(tasks).where(eq(tasks.id, id)).run();
    });
    this.unreadableEnv.delete(id);
  }

  archiveTask(id: string): void {
    const db = this.db();
    db.update(tasks)
      .set({ archivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, id))
      .run();
  }

  reorderTasks(projectId: string, orderedTaskIds: string[]): void {
    const db = this.db();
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

  restoreTask(id: string): void {
    const db = this.db();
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

  // ── Task ports ───────────────────────────────────────────

  getTaskPorts(taskId: string): TaskPort[] {
    const db = this.db();
    const rows = db
      .select()
      .from(taskPorts)
      .where(eq(taskPorts.taskId, taskId))
      .orderBy(asc(taskPorts.label))
      .all();
    return rows.map(mapTaskPort);
  }

  /** The whole snapshot, never a diff: the allocator's output is the truth, and a
   *  stale row from an older .dash/ports.json would break the env-var contract. */
  setTaskPorts(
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
    const db = this.db();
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
    return this.getTaskPorts(taskId);
  }

  /** Host ports other tasks claim, for the allocator's collision probe. Archived
   *  tasks' ports are free to re-issue. */
  getTakenHostPorts(excludeTaskId?: string): Set<number> {
    const db = this.db();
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

  /** For a shell PTY to merge port env vars without the renderer passing taskId. */
  getTaskByPath(path: string): StoredTask | undefined {
    const db = this.db();
    const row = db.select().from(tasks).where(eq(tasks.path, path)).get();
    return row ? mapTask(row, this.unreadableEnv) : undefined;
  }

  /** Every task at `path`: one per worktree, or the tasks working in the
   *  project's own checkout, which share its path. */
  getTasksByPath(path: string): StoredTask[] {
    const db = this.db();
    return db
      .select()
      .from(tasks)
      .where(eq(tasks.path, path))
      .all()
      .map((row) => mapTask(row, this.unreadableEnv));
  }

  /** Whether another task, archived or not, works in `task`'s folder: Claude
   *  Code keeps one transcript dir per folder, so theirs sit beside its own. */
  sharesTranscriptDir(task: Pick<Task, 'id' | 'path'>): boolean {
    return this.getTasksByPath(task.path).some((t) => t.id !== task.id);
  }
}

/** The app's database. */
export const databaseService = new DatabaseService();
