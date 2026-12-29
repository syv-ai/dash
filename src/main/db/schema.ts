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
import { DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import type { LeveledSetting } from '@shared/leveledSettings';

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
    useWorktree: integer('use_worktree', { mode: 'boolean' }).default(true),
    // 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions' — see PermissionMode in shared/types
    permissionMode: text('permission_mode').notNull().default('default'),
    // 'default' | 'opus' | 'sonnet' | 'haiku' | 'fable' — see TaskModel in shared/types.
    // 'default' → no `--model` flag (respect the user's Claude Code config).
    model: text('model').notNull().default('default'),
    linkedItems: text('linked_items'),
    contextPrompt: text('context_prompt'),
    // The prompt the next session is dispatched with; null once one is recorded with it.
    pendingPrompt: text('pending_prompt'),
    // When it began to wait (epoch ms): only a job made after that can have it.
    // Null for one from before this column.
    pendingPromptSince: integer('pending_prompt_since'),
    // The session whose conversation the task's own began as a copy of; null for
    // none. Left out of StoredTask: the dispatch that copies it (getOwedCopy) and
    // the token totals, which leave out what that session spent, read it.
    forkedFrom: text('forked_from'),
    // Whether that copy is still to be made: true until a session of the task's
    // own is seen to have a transcript, and never again after that.
    copyOwed: integer('copy_owed', { mode: 'boolean' }).notNull().default(false),
    branchCreatedByDash: integer('branch_created_by_dash', { mode: 'boolean' }).default(false),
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
    // The account (accounts.id) the task's job and conversation are in; says
    // nothing while it has neither.
    sessionHome: text('session_home').notNull().default(DEFAULT_ACCOUNT_ID),
    // While the conversation moves to another account: the full path of the copy
    // of its transcript that is to go. session_home alone says which one is the
    // conversation, so a move cut short anywhere is ended by deleting this one.
    // Left out of StoredTask: only the move reads it (getSpareTranscript).
    spareTranscript: text('spare_transcript'),
    // That copy has something in it the conversation hasn't, so it stays; the person has been told.
    spareStays: integer('spare_stays', { mode: 'boolean' }).notNull().default(false),
    // The generation of the task's settings file its job last started on
    // (TASK_SETTINGS_GENERATION): a job on an older one hasn't read what the
    // file holds now, its hooks among it.
    settingsGeneration: integer('settings_generation').notNull().default(0),
    archivedAt: text('archived_at'),
    // Control API: whether the task's session can reach Dash with dashctl.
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
    // Nobody watches the session: what would wait on them is denied (the settings
    // file's permissions.denyInsteadOfPrompting), and it is told so.
    denyInsteadOfPrompting: integer('deny_instead_of_prompting', { mode: 'boolean' })
      .notNull()
      .default(false),
    // Whether the person, or an agent over dashctl, wants Remote Control on for the task,
    // whatever job runs it: 'on'; 'lost' (wanted, but it went off or didn't connect, and the
    // person was told); 'off' (turned off). 'default' is no choice: the task had a link only
    // as their Claude Code turns it on everywhere. Null when it never had one.
    remoteControl: text('remote_control', { enum: ['on', 'lost', 'off', 'default'] }),
    // The main task it is under (shared/mainTask); null at the top level.
    parentTaskId: text('parent_task_id'),
    // The task that created it through the control API (null if a person did). It
    // keeps its say over the task wherever that is moved (control/scope.ts).
    createdByTaskId: text('created_by_task_id'),
    // Pinned to the top of the sidebar's task list.
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    // Agents (dashctl) can't archive or delete it; a person can.
    protected: integer('is_protected', { mode: 'boolean' }).notNull().default(false),
    // The sidebar tabs the person shows or hides for this task (TabChoices), as
    // JSON; null when it inherits them all.
    sidebarTabs: text('sidebar_tabs'),
    // Whether its session shows as a conversation; null goes by the setting.
    showConversation: integer('show_conversation', { mode: 'boolean' }),
    // The artifacts the person took off its conversation (DetachedArtifacts), as
    // JSON; null for none. Claude Code's transcript has no word of it.
    detachedArtifacts: text('detached_artifacts'),
    sortOrder: integer('sort_order').notNull().default(0),
    // The sum of the task's sessions' totals (taskSessions) and the earlier_*
    // pair below, written with them (DatabaseService.recordTokenRead).
    totalTokens: integer('total_tokens').notNull().default(0),
    totalCostUsd: real('total_cost_usd').notNull().default(0),
    // What a total from before sessions had their own counts for sessions not
    // read since: for good where Claude Code has deleted their transcripts.
    earlierTokens: integer('earlier_tokens').notNull().default(0),
    earlierCostUsd: real('earlier_cost_usd').notNull().default(0),
    // When the transcript read behind the two totals started (not when they were written).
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

// Claude accounts (shared/accounts): a name for a Claude Code config folder.
// The default account's row is made by the migration, with no folder.
export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  configDir: text('config_dir'),
});

// What each level sets of the settings that have levels (shared/leveledSettings);
// a level with no row inherits. `scope_id` is '' for the app. No foreign key, as
// a row's parent is in one of two tables: DatabaseService deletes a task's and a
// project's with them.
export const levelValues = sqliteTable(
  'level_values',
  {
    scope: text('scope', { enum: ['app', 'project', 'task'] }).notNull(),
    scopeId: text('scope_id').notNull(),
    key: text('key').$type<LeveledSetting>().notNull(),
    value: text('value').notNull(),
  },
  (table) => ({ pk: primaryKey({ columns: [table.scope, table.scopeId, table.key] }) }),
);

/** The settings main keeps for the whole app (`services/settings`): a row per one the person set. */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  /** JSON; the env vars' as `tasks.env`. */
  value: text('value').notNull(),
});

// Drawer tabs per task, so main can change the tab list (add a service's tab)
// without the renderer. `id` matches the PTY id when the tab owns one.
export const drawerTabs = sqliteTable(
  'drawer_tabs',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // TabKind (@shared/drawerTabs)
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
    // 'fixed' | 'hash' | 'override' | 'probe' — see PortSource in shared/ports
    source: text('source').notNull(),
    // Optional repo-specific service commands (see workspacePortsConfig.ServiceCommands).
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

// Per-project dismissal of a wizard ("Never for this project"); absence =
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

// Every Claude Code session a task ran, and where its transcript is: the
// current one and those before a /clear or a fresh restart. A task's token
// totals, its transcript and the session it resumes are read from here, never
// from what its folder holds: a folder can hold other tasks' sessions and the
// person's own, and a session that enters another worktree takes its
// transcript there.
export const taskSessions = sqliteTable(
  'task_sessions',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    sessionId: text('session_id').notNull(),
    /** As the session's hooks last named it; null until one has. */
    transcriptPath: text('transcript_path'),
    /** Tokens and cost as last read, kept once the transcript is gone. Null:
     *  not read yet, and counted in the task's earlier_* pair. */
    totalTokens: integer('total_tokens').default(0),
    totalCostUsd: real('total_cost_usd').default(0),
  },
  (table) => ({ pk: primaryKey({ columns: [table.taskId, table.sessionId] }) }),
);
