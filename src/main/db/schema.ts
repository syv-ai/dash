// migrate.ts is the schema; these mirror only the tables DatabaseService queries through drizzle.
import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
  primaryKey,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    path: text('path').notNull(),
    isGitRepo: integer('is_git_repo', { mode: 'boolean' }).default(true),
    gitRemote: text('git_remote'),
    gitBranch: text('git_branch'),
    baseRef: text('base_ref'),
    // Set while the project is archived: hidden from the project list, its
    // task sessions asleep. Restoring clears it.
    archivedAt: text('archived_at'),
    // When the project's Claude memory was last looked at (epoch ms): memories
    // written after it count as new on the project row. Opening the memory
    // modal moves it to now.
    memorySeenAt: integer('memory_seen_at'),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pathIdx: uniqueIndex('idx_projects_path').on(table.path),
  }),
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    branch: text('branch').notNull(),
    path: text('path').notNull(),
    status: text('status').notNull().default('idle'),
    useWorktree: integer('use_worktree', { mode: 'boolean' }).default(true),
    // Deprecated since 0.10: replaced by permission_mode. Kept so existing DBs
    // don't break; do not read or write. New rows leave this at default (false).
    autoApprove: integer('auto_approve', { mode: 'boolean' }).default(false),
    // 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions' — see PermissionMode in shared/types
    permissionMode: text('permission_mode').notNull().default('default'),
    // 'default' | 'opus' | 'sonnet' | 'haiku' | 'fable' — see TaskModel in shared/types.
    // 'default' → no `--model` flag (respect the user's Claude Code config).
    model: text('model').notNull().default('default'),
    linkedItems: text('linked_items'),
    contextPrompt: text('context_prompt'),
    branchCreatedByDash: integer('branch_created_by_dash', { mode: 'boolean' }).default(false),
    // Deprecated since 0.9.9; kept to avoid a destructive migration. Do not read or write.
    lastSessionId: text('last_session_id'),
    // The pre-0.16 worktree path of a moved task, or null. Resume and token totals
    // look in both transcript dirs.
    previousPath: text('previous_path'),
    // Claude Code supervisor job for the task's session (0.16): the short job
    // id from `claude agents --json`, the session UUID for `--bg --resume`, and
    // when the session was last stopped (archive / idle stop). Null until the
    // task's first dispatch.
    jobId: text('job_id'),
    sessionId: text('session_id'),
    sessionStoppedAt: text('session_stopped_at'),
    archivedAt: text('archived_at'),
    // Control API: whether the task's session can reach Dash with dashctl, and the
    // task that created this one through the API (null if a person did).
    dashAccess: integer('dash_access', { mode: 'boolean' }).notNull().default(false),
    // The person's own `claude` flags for the task's session, as typed; null
    // when none (validateExtraArgs checks them at save and at dispatch).
    extraArgs: text('extra_args'),
    // `--add-dir` folders, a JSON array of full paths; null when none.
    addDirs: text('add_dirs'),
    // `--effort` for the session (TaskEffort); null → Settings → Claude's default.
    effort: text('effort'),
    // The custom agent the session runs as (`--agent`); fixed at creation.
    agent: text('agent'),
    // The task's own env vars for its session, a JSON object with each value
    // encrypted where there is a keychain (taskEnvColumn.ts); null when none.
    env: text('env'),
    // Deny a call that would wait on a permission prompt (the settings file's
    // permissions.denyInsteadOfPrompting).
    denyInsteadOfPrompting: integer('deny_instead_of_prompting', { mode: 'boolean' })
      .notNull()
      .default(false),
    parentTaskId: text('parent_task_id'),
    // Pinned to the top of the sidebar's task list.
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    // Agents (dashctl) can't archive or delete it; a person can.
    protected: integer('is_protected', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    totalTokens: integer('total_tokens').notNull().default(0),
    totalCostUsd: real('total_cost_usd').notNull().default(0),
    tokensBackfilledAt: text('tokens_backfilled_at'),
    // FK pointer to drawer_tabs.id. Nullable when a task has no tabs.
    activeDrawerTabId: text('active_drawer_tab_id'),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    projectIdIdx: index('idx_tasks_project_id').on(table.projectId),
  }),
);

export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(false),
    isMain: integer('is_main', { mode: 'boolean' }).notNull().default(false),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    taskIdIdx: index('idx_conversations_task_id').on(table.taskId),
  }),
);

// Drawer tabs per task, so main can change the tab list (add the ports TUI tab)
// without the renderer. `id` matches the PTY id when the tab owns one.
export const drawerTabs = sqliteTable(
  'drawer_tabs',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'shell' | 'tui'
    featureId: text('feature_id'),
    label: text('label').notNull(),
    position: integer('position').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => ({
    taskPosIdx: index('idx_drawer_tabs_task').on(table.taskId, table.position),
  }),
);

// One row per port assignment: Tier 1 (fixed) has null env_var / default_port,
// Tier 2 (allocated) both. Re-allocated on every worktree setup; the DB is the
// truth for which host ports are taken across tasks.
export const taskPorts = sqliteTable(
  'task_ports',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    envVar: text('env_var'),
    defaultPort: integer('default_port'),
    hostPort: integer('host_port').notNull(),
    // 'fixed' | 'hash' | 'override' | 'probe' — see PortSource in PortAllocator
    source: text('source').notNull(),
    // Optional repo-specific service commands (see WorkspacePortsService.ServiceCommands).
    runCommand: text('run_command'),
    stopCommand: text('stop_command'),
    logsCommand: text('logs_command'),
    cwd: text('cwd'),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    taskIdIdx: index('idx_task_ports_task_id').on(table.taskId),
    hostPortIdx: index('idx_task_ports_host_port').on(table.hostPort),
  }),
);

// Per-project dismissal of a TUI feature ("Never for this project"); absence =
// never dismissed.
export const featureDismissals = sqliteTable(
  'feature_dismissals',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    featureId: text('feature_id').notNull(),
    dismissedAt: text('dismissed_at').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.projectId, table.featureId] }),
  }),
);

// Every Claude Code session a task ran (its transcript is
// `<session id>.jsonl` in the folder's transcript dir): the current one and
// those before a /clear or a fresh restart. Tasks with no branch share a
// folder, and so its transcripts; their token totals count only their own.
export const taskSessions = sqliteTable(
  'task_sessions',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    sessionId: text('session_id').notNull(),
  },
  (table) => ({ pk: primaryKey({ columns: [table.taskId, table.sessionId] }) }),
);
