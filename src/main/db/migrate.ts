import type Database from 'better-sqlite3';
import { getRawDb } from './client';

/** What the migrations ask the services; main.ts passes it through DatabaseService.initialize. */
export interface MigrationPorts {
  /** Whether a folder holds `.git` (gitPresence.hasGit): is_git_repo follows the disk on every start. */
  hasGit: (dir: string) => boolean;
}

/** The highest `user_version` a migration here sets: a database above it is newer than this build. */
export const USER_VERSION = 1;

/**
 * Migrate `target`, by default the app's open database.
 *
 * Every step is idempotent: it runs on every start, and an older build runs
 * its own steps on a database a newer one has migrated. A one-time data
 * migration bumps `user_version` (and `USER_VERSION`) or rides a schema
 * change: a dev build on the installed app's data (`migrationGuard.ts`) sees
 * only those two, so one that does neither would rewrite that data unasked.
 */
export function runMigrations({ hasGit }: MigrationPorts, target?: Database.Database): void {
  const rawDb = target ?? getRawDb();
  if (!rawDb) throw new Error('Raw database not available');
  const hasColumn = (table: string, column: string) =>
    (
      rawDb
        .prepare(`SELECT COUNT(*) AS c FROM pragma_table_info(?) WHERE name = ?`)
        .get(table, column) as { c: number }
    ).c > 0;

  rawDb.pragma('foreign_keys = OFF');

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      git_remote TEXT,
      git_branch TEXT,
      base_ref TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  rawDb.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_path ON projects(path);`);

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      branch TEXT NOT NULL,
      path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      use_worktree INTEGER DEFAULT 1,
      auto_approve INTEGER DEFAULT 0,
      archived_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  rawDb.exec(`CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);`);

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0,
      is_main INTEGER NOT NULL DEFAULT 0,
      display_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  rawDb.exec(`CREATE INDEX IF NOT EXISTS idx_conversations_task_id ON conversations(task_id);`);

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS diff_editor_comments (
      id          TEXT PRIMARY KEY,
      task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      file_path   TEXT NOT NULL,
      start_line  INTEGER NOT NULL,
      end_line    INTEGER NOT NULL,
      text        TEXT NOT NULL,
      sent        INTEGER NOT NULL DEFAULT 0,
      view_scope  TEXT NOT NULL DEFAULT 'live',
      created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  rawDb.exec(
    `CREATE INDEX IF NOT EXISTS idx_diff_editor_comments_task_file
       ON diff_editor_comments(task_id, file_path);`,
  );

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS task_ports (
      id            TEXT PRIMARY KEY,
      task_id       TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      label         TEXT NOT NULL,
      env_var       TEXT,
      default_port  INTEGER,
      host_port     INTEGER NOT NULL,
      source        TEXT NOT NULL,
      created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at    TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  rawDb.exec(`CREATE INDEX IF NOT EXISTS idx_task_ports_task_id ON task_ports(task_id);`);
  rawDb.exec(`CREATE INDEX IF NOT EXISTS idx_task_ports_host_port ON task_ports(host_port);`);

  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN auto_approve INTEGER DEFAULT 0`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN linked_issues TEXT`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN linked_items TEXT`);
  } catch {
    /* already exists */
  }

  // Migrate legacy linked_issues (number[]) → linked_items (LinkedItem[])
  try {
    const rows = rawDb
      .prepare(
        `SELECT id, linked_issues FROM tasks WHERE linked_issues IS NOT NULL AND linked_items IS NULL`,
      )
      .all() as { id: string; linked_issues: string }[];
    for (const row of rows) {
      try {
        const nums: number[] = JSON.parse(row.linked_issues);
        if (Array.isArray(nums) && nums.length > 0) {
          const items = nums.map((n) => ({ provider: 'github', id: n, title: '', url: '' }));
          rawDb
            .prepare(`UPDATE tasks SET linked_items = ? WHERE id = ?`)
            .run(JSON.stringify(items), row.id);
        }
      } catch {
        /* skip malformed */
      }
    }
  } catch {
    /* migration best effort */
  }

  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN branch_created_by_dash INTEGER DEFAULT 0`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* column already exists — skip ALTER and backfill */
  }

  const needsBackfill = rawDb
    .prepare(`SELECT COUNT(*) as cnt FROM tasks WHERE sort_order != 0`)
    .get() as { cnt: number };
  if (needsBackfill.cnt === 0) {
    const backfillTxn = rawDb.transaction(() => {
      const rows = rawDb
        .prepare(`SELECT id, project_id FROM tasks ORDER BY project_id, created_at DESC`)
        .all() as { id: string; project_id: string }[];
      const counters = new Map<string, number>();
      const update = rawDb.prepare(`UPDATE tasks SET sort_order = ? WHERE id = ?`);
      for (const r of rows) {
        const n = counters.get(r.project_id) ?? 0;
        update.run(n, r.id);
        counters.set(r.project_id, n + 1);
      }
    });
    backfillTxn();
  }
  try {
    rawDb.exec(`ALTER TABLE projects ADD COLUMN is_git_repo INTEGER DEFAULT 1`);
  } catch {
    /* already exists */
  }

  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN context_prompt TEXT`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('duplicate column')) {
      console.error('[migrate] Failed to add context_prompt column:', err);
    }
  }

  // Worktree setup and teardown scripts are gone: drop their columns, each
  // checked first so this runs once per column.
  for (const [table, col] of [
    ['projects', 'worktree_setup_script'],
    ['tasks', 'setup_script'],
    ['tasks', 'teardown_script'],
  ] as const) {
    if (hasColumn(table, col)) rawDb.exec(`ALTER TABLE ${table} DROP COLUMN ${col}`);
  }

  // Deprecated since 0.9.9 — kept so existing DBs don't break, but no longer
  // read or written. See schema.ts for rationale. Do not remove this migration.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN last_session_id TEXT`);
  } catch {
    /* already exists */
  }

  // Sync is_git_repo with the disk on every start (a folder `git init`ed or
  // stripped of `.git` while Dash was closed); `gitPresenceWatch` follows it live.
  try {
    const allProjects = rawDb.prepare(`SELECT id, path FROM projects`).all() as {
      id: string;
      path: string;
    }[];
    for (const proj of allProjects) {
      rawDb
        .prepare(`UPDATE projects SET is_git_repo = ? WHERE id = ?`)
        .run(hasGit(proj.path) ? 1 : 0, proj.id);
    }
  } catch {
    /* best effort */
  }

  // permission_mode replaces auto_approve. Backfill existing yolo'd tasks.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'default'`);
    rawDb.exec(`UPDATE tasks SET permission_mode = 'bypassPermissions' WHERE auto_approve = 1`);
  } catch {
    /* already exists */
  }

  // Per-task starting model. 'default' = no `--model` flag (respect the user's
  // Claude Code config); see TaskModel in shared/types.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN model TEXT NOT NULL DEFAULT 'default'`);
  } catch {
    /* already exists */
  }

  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN total_cost_usd REAL NOT NULL DEFAULT 0`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN tokens_backfilled_at TEXT`);
  } catch {
    /* already exists */
  }
  // Before 0.16.15 transcript lookups mis-encoded `.claude/worktrees` paths, so
  // worktree tasks were backfilled with zero tokens. Backfill those once more
  // (only zeros: transcripts Claude Code has since pruned would erase a real total).
  if ((rawDb.pragma('user_version', { simple: true }) as number) < 1) {
    rawDb.exec(`UPDATE tasks SET tokens_backfilled_at = NULL WHERE total_tokens = 0`);
    rawDb.pragma('user_version = 1');
  }

  // Drawer tabs replace per-task localStorage keys for tab state. id matches
  // the PTY id when the tab owns one (e.g. 'shell:t1' or 'ports-tui:t1').
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS drawer_tabs (
      id           TEXT PRIMARY KEY,
      task_id      TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      kind         TEXT NOT NULL,
      feature_id   TEXT,
      label        TEXT NOT NULL,
      position     INTEGER NOT NULL,
      created_at   INTEGER NOT NULL
    );
  `);
  rawDb.exec(`CREATE INDEX IF NOT EXISTS idx_drawer_tabs_task ON drawer_tabs (task_id, position);`);

  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN active_drawer_tab_id TEXT`);
  } catch {
    /* already exists */
  }

  for (const col of ['run_command', 'stop_command', 'logs_command', 'cwd']) {
    try {
      rawDb.exec(`ALTER TABLE task_ports ADD COLUMN ${col} TEXT`);
    } catch {
      /* already exists */
    }
  }

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS feature_dismissals (
      project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      feature_id   TEXT NOT NULL,
      dismissed_at TEXT NOT NULL,
      PRIMARY KEY (project_id, feature_id)
    );
  `);

  // One-time move of the old ports dismissal column into feature_dismissals,
  // then drop the column. Guarded by a pragma check so it runs exactly once.
  const hadPortsDismissCol =
    (
      rawDb
        .prepare(
          `SELECT COUNT(*) AS c FROM pragma_table_info('projects')
           WHERE name = 'ports_setup_dismissed_at'`,
        )
        .get() as { c: number }
    ).c > 0;
  if (hadPortsDismissCol) {
    rawDb.exec(`
      INSERT OR IGNORE INTO feature_dismissals (project_id, feature_id, dismissed_at)
      SELECT id, 'ports', ports_setup_dismissed_at FROM projects
      WHERE ports_setup_dismissed_at IS NOT NULL;
    `);
    rawDb.exec(`ALTER TABLE projects DROP COLUMN ports_setup_dismissed_at`);
  }

  // Diff comments gained a view scope (anchor to 'live' working/branch diff vs
  // a frozen 'commit:<hash>'). Existing rows predate scoping → default 'live'.
  try {
    rawDb.exec(
      `ALTER TABLE diff_editor_comments ADD COLUMN view_scope TEXT NOT NULL DEFAULT 'live'`,
    );
  } catch {
    /* already exists */
  }

  // Diff comments double as PR review drafts: which side of the diff, the
  // remote thread a reply answers, and whether the user or an agent wrote it.
  for (const column of [
    `side TEXT NOT NULL DEFAULT 'RIGHT'`,
    `reply_to TEXT`,
    `author TEXT NOT NULL DEFAULT 'user'`,
  ]) {
    try {
      rawDb.exec(`ALTER TABLE diff_editor_comments ADD COLUMN ${column}`);
    } catch {
      /* already exists */
    }
  }

  // A PR view holds both notes (local, for the agent) and comments (review
  // drafts Submit posts). Every PR-scoped row before this was a draft.
  try {
    rawDb.exec(`ALTER TABLE diff_editor_comments ADD COLUMN kind TEXT NOT NULL DEFAULT 'note'`);
    rawDb.exec(`UPDATE diff_editor_comments SET kind = 'comment' WHERE view_scope LIKE 'pr:%'`);
  } catch {
    /* already exists */
  }

  // Unused since the In-review mode went; kept so existing rows aren't dropped.
  // It held the PRs a task was reviewing, whose view wrote comments, not notes.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS pr_reviews_in_progress (
      task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      provider    TEXT NOT NULL,
      number      INTEGER NOT NULL,
      started_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (task_id, provider, number)
    );
  `);

  // A task's draft summary for a PR: the review's PR-level comment, which
  // Submit posts with the verdict. The person or the task's agent writes it.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS pr_review_summaries (
      task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      provider    TEXT NOT NULL,
      number      INTEGER NOT NULL,
      body        TEXT NOT NULL,
      author      TEXT NOT NULL DEFAULT 'user',
      updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (task_id, provider, number)
    );
  `);

  // A task moved out of the pre-0.16 `<parent>/worktrees/` keeps its old path, so
  // transcripts under the old cwd still count for resume and token totals.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN previous_path TEXT`);
  } catch {
    /* already exists */
  }

  // Task sessions run under Claude Code's supervisor from 0.16: the job id and
  // session UUID identify the session across Dash restarts; session_stopped_at
  // records the last Dash- or supervisor-initiated stop.
  for (const col of ['job_id', 'session_id', 'session_stopped_at']) {
    try {
      rawDb.exec(`ALTER TABLE tasks ADD COLUMN ${col} TEXT`);
    } catch {
      /* already exists */
    }
  }

  // Archived projects: set while the project is out of the project list.
  try {
    rawDb.exec(`ALTER TABLE projects ADD COLUMN archived_at TEXT`);
  } catch {
    /* already exists */
  }

  // Memory badge: when the project's Claude memory was last seen (epoch ms).
  // Existing projects start as seen now, so a project's older memories don't
  // all show up as new on the first launch.
  const hasMemorySeenCol =
    (
      rawDb
        .prepare(
          `SELECT COUNT(*) AS c FROM pragma_table_info('projects') WHERE name = 'memory_seen_at'`,
        )
        .get() as { c: number }
    ).c > 0;
  if (!hasMemorySeenCol) {
    rawDb.transaction(() => {
      rawDb.exec(`ALTER TABLE projects ADD COLUMN memory_seen_at INTEGER`);
      rawDb.prepare(`UPDATE projects SET memory_seen_at = ?`).run(Date.now());
    })();
  }

  // dash_access lets a task's session reach Dash (dashctl); parent_task_id is
  // the task that created it through the API (null for a person's).
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN dash_access INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN parent_task_id TEXT`);
  } catch {
    /* already exists */
  }

  // A favourite task stays at the top of the sidebar's task list, asleep or not.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* already exists */
  }

  // The person's own `claude` flags for a task's session (Extra arguments).
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN extra_args TEXT`);
  } catch {
    /* already exists */
  }
  // Extra folders a task's session may read and edit (`--add-dir`), as JSON.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN add_dirs TEXT`);
  } catch {
    /* already exists */
  }
  // A task's own effort (`--effort`), over Settings → Claude's default.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN effort TEXT`);
  } catch {
    /* already exists */
  }
  // The custom agent a task's session runs as (`--agent`), fixed at creation.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN agent TEXT`);
  } catch {
    /* already exists */
  }
  // A task's own env vars (JSON), and whether its session denies instead of prompting.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN env TEXT`);
  } catch {
    /* already exists */
  }
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN deny_instead_of_prompting INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* already exists */
  }
  // A protected task: agents (dashctl) can't archive or delete it.
  try {
    rawDb.exec(`ALTER TABLE tasks ADD COLUMN is_protected INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* already exists */
  }

  // The PR a task reviews, when the person picked one (else its own open PR is
  // the target): main and dashctl default to it.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS task_review_targets (
      task_id   TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
      provider  TEXT NOT NULL,
      number    INTEGER NOT NULL,
      set_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // The PR files a task's reviewer marked viewed, with the blob they saw: a
  // push that changes the file un-views it.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS pr_viewed_files (
      task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      provider   TEXT NOT NULL,
      number     INTEGER NOT NULL,
      path       TEXT NOT NULL,
      blob       TEXT NOT NULL,
      viewed_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (task_id, provider, number, path)
    );
  `);

  // Every session a task ran (schema.taskSessions), seeded with each task's
  // current one.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS task_sessions (
      task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      PRIMARY KEY (task_id, session_id)
    );
    INSERT OR IGNORE INTO task_sessions (task_id, session_id)
      SELECT id, session_id FROM tasks WHERE session_id IS NOT NULL;
  `);

  // A PR line draft records the PR head its lines are in, so one written before
  // the author pushed isn't posted on other code. Older drafts don't know it.
  try {
    rawDb.exec(`ALTER TABLE diff_editor_comments ADD COLUMN commit_sha TEXT`);
  } catch {
    /* already exists */
  }

  // A draft's version is a revision main counts, not its updated_at, which
  // can repeat within a millisecond (D100). Every row there is starts at 1.
  // Added only when missing, so any other failure stops the start.
  if (!hasColumn('diff_editor_comments', 'revision')) {
    rawDb.exec(`ALTER TABLE diff_editor_comments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1`);
  }

  rawDb.pragma('foreign_keys = ON');
}
