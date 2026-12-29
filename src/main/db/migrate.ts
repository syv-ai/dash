import * as path from 'path';
import type Database from 'better-sqlite3';
import { caught } from '@shared/caught';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';

/** What the migrations ask the services; main.ts passes it through databaseService.initialize. */
export interface MigrationPorts {
  /** Whether a folder holds `.git` (gitPresence.hasGit): is_git_repo follows the disk on every start. */
  hasGit: (dir: string) => boolean;
  /**
   * The session transcripts Claude Code keeps for a folder (their paths), for
   * the one-time seed of task_sessions. Left out, nothing is seeded.
   */
  transcriptsIn?: (folder: string) => string[];
}

/** The highest `user_version` a migration here sets: a database above it is newer than this build. */
export const USER_VERSION = 2;

/**
 * Bring `rawDb` to this build's schema.
 *
 * Every step is idempotent: it runs on every start, and an older build runs
 * its own steps on a database a newer one has migrated. A one-time data
 * migration bumps `user_version` (and `USER_VERSION`) or rides a schema
 * change: a dev build on the installed app's data (`migrationGuard.ts`) sees
 * only those two, so one that does neither would rewrite that data unasked.
 *
 * Dead data leaves the CREATE, the drizzle mirror (schema.ts) and existing
 * databases together, so every database has one shape. An older build re-adds
 * what it still uses with its own step.
 */
export function runMigrations(
  { hasGit, transcriptsIn }: MigrationPorts,
  rawDb: Database.Database,
): void {
  const hasColumn = (table: string, column: string) =>
    (
      rawDb
        .prepare(`SELECT COUNT(*) AS c FROM pragma_table_info(?) WHERE name = ?`)
        .get(table, column) as { c: number }
    ).c > 0;
  /** Add `column` where it is missing; true when it was added. Any other failure stops the start. */
  const addColumn = (table: string, column: string, ddl: string): boolean => {
    if (hasColumn(table, column)) return false;
    rawDb.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    return true;
  };
  const dropColumn = (table: string, column: string) => {
    if (hasColumn(table, column)) rawDb.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  };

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

  // `status` is read by nothing, but an older build's INSERT names it: it stays
  // (unmirrored, never written) so a database another build opens keeps working.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      branch TEXT NOT NULL,
      path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      use_worktree INTEGER DEFAULT 1,
      archived_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  rawDb.exec(`CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);`);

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

  addColumn('tasks', 'linked_items', 'TEXT');

  addColumn('tasks', 'branch_created_by_dash', 'INTEGER DEFAULT 0');

  // Number each project's tasks newest first, once, when the column arrives.
  if (addColumn('tasks', 'sort_order', 'INTEGER NOT NULL DEFAULT 0')) {
    rawDb.transaction(() => {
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
    })();
  }
  addColumn('projects', 'is_git_repo', 'INTEGER DEFAULT 1');
  addColumn('tasks', 'context_prompt', 'TEXT');

  // Sync is_git_repo with the disk on every start (a folder `git init`ed or
  // stripped of `.git` while Dash was closed); `gitPresenceWatcher` follows it live.
  // Not the orchestrator's: Dash's own folder is never a repository to Dash, even
  // when the data folder sits inside one.
  try {
    const allProjects = rawDb
      .prepare(`SELECT id, path FROM projects WHERE id != ?`)
      .all(ORCHESTRATOR_PROJECT_ID) as {
      id: string;
      path: string;
    }[];
    for (const proj of allProjects) {
      rawDb
        .prepare(`UPDATE projects SET is_git_repo = ? WHERE id = ?`)
        .run(hasGit(proj.path) ? 1 : 0, proj.id);
    }
  } catch (err) {
    /* best effort */
    caught('db.markGitProjects', err);
  }

  // permission_mode replaces auto_approve, which is dropped below: a task that
  // auto-approved bypasses permissions.
  if (
    addColumn('tasks', 'permission_mode', `TEXT NOT NULL DEFAULT 'default'`) &&
    hasColumn('tasks', 'auto_approve')
  ) {
    rawDb.exec(`UPDATE tasks SET permission_mode = 'bypassPermissions' WHERE auto_approve = 1`);
  }

  // Dead data, after the steps above carried what it held over: conversations
  // were written and never read, pr_reviews_in_progress went with the
  // In-review mode, the job and session ids replaced last_session_id, and
  // linked_items replaced linked_issues. So did worktree setup and teardown
  // scripts, and their columns.
  rawDb.exec(`DROP TABLE IF EXISTS conversations; DROP TABLE IF EXISTS pr_reviews_in_progress;`);
  for (const [table, col] of [
    ['tasks', 'linked_issues'],
    ['tasks', 'auto_approve'],
    ['tasks', 'last_session_id'],
    ['projects', 'worktree_setup_script'],
    ['tasks', 'setup_script'],
    ['tasks', 'teardown_script'],
  ] as const) {
    dropColumn(table, col);
  }

  // Per-task starting model. 'default' = no `--model` flag (respect the user's
  // Claude Code config); see TaskModel in shared/types.
  addColumn('tasks', 'model', `TEXT NOT NULL DEFAULT 'default'`);

  addColumn('tasks', 'total_tokens', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('tasks', 'total_cost_usd', 'REAL NOT NULL DEFAULT 0');
  addColumn('tasks', 'tokens_backfilled_at', 'TEXT');
  // Stamp a fresh or older database with USER_VERSION, which the shared-data guard compares against.
  if ((rawDb.pragma('user_version', { simple: true }) as number) < USER_VERSION) {
    rawDb.pragma(`user_version = ${USER_VERSION}`);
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

  addColumn('tasks', 'active_drawer_tab_id', 'TEXT');

  for (const col of ['run_command', 'stop_command', 'logs_command', 'cwd']) {
    addColumn('task_ports', col, 'TEXT');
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
  // then drop the column.
  if (hasColumn('projects', 'ports_setup_dismissed_at')) {
    rawDb.exec(`
      INSERT OR IGNORE INTO feature_dismissals (project_id, feature_id, dismissed_at)
      SELECT id, 'ports', ports_setup_dismissed_at FROM projects
      WHERE ports_setup_dismissed_at IS NOT NULL;
    `);
    rawDb.exec(`ALTER TABLE projects DROP COLUMN ports_setup_dismissed_at`);
  }

  // Diff comments gained a view scope (anchor to 'live' working/branch diff vs
  // a frozen 'commit:<hash>'). Existing rows predate scoping → default 'live'.
  addColumn('diff_editor_comments', 'view_scope', `TEXT NOT NULL DEFAULT 'live'`);

  // Diff comments double as PR review drafts: which side of the diff, the
  // remote thread a reply answers, and whether the user or an agent wrote it.
  addColumn('diff_editor_comments', 'side', `TEXT NOT NULL DEFAULT 'RIGHT'`);
  addColumn('diff_editor_comments', 'reply_to', 'TEXT');
  addColumn('diff_editor_comments', 'author', `TEXT NOT NULL DEFAULT 'user'`);

  // A PR view holds both notes (local, for the agent) and comments (review
  // drafts Submit posts). Every PR-scoped row before this was a draft.
  if (addColumn('diff_editor_comments', 'kind', `TEXT NOT NULL DEFAULT 'note'`)) {
    rawDb.exec(`UPDATE diff_editor_comments SET kind = 'comment' WHERE view_scope LIKE 'pr:%'`);
  }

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
  addColumn('tasks', 'previous_path', 'TEXT');

  // Task sessions run under Claude Code's supervisor from 0.16: the job id and
  // session UUID identify the session across Dash restarts; session_stopped_at
  // records the last Dash- or supervisor-initiated stop.
  for (const col of ['job_id', 'session_id', 'session_stopped_at']) {
    addColumn('tasks', col, 'TEXT');
  }
  // 0 for every job from before the column: none has read a settings file
  // that carries its hooks (schema.ts).
  addColumn('tasks', 'settings_generation', 'INTEGER NOT NULL DEFAULT 0');

  // Archived projects: set while the project is out of the project list.
  addColumn('projects', 'archived_at', 'TEXT');

  // Memory badge: when the project's Claude memory was last seen (epoch ms).
  // Existing projects start as seen now, so a project's older memories don't
  // all show up as new on the first launch.
  rawDb.transaction(() => {
    if (addColumn('projects', 'memory_seen_at', 'INTEGER')) {
      rawDb.prepare(`UPDATE projects SET memory_seen_at = ?`).run(Date.now());
    }
  })();

  // When each memory in a project's memory folder was added: JSON, file name to
  // epoch ms, null where that isn't known. A row is there from the first look
  // at that folder (services/memory/MemoryDates.ts). The project's folder can
  // change (its path moves, a subfolder becomes a repository); each keeps its own.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS memory_dates (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      dir        TEXT NOT NULL,
      dates      TEXT NOT NULL,
      PRIMARY KEY (project_id, dir)
    );
  `);

  // dash_access lets a task's session reach Dash (dashctl); parent_task_id is
  // the main task it is under.
  addColumn('tasks', 'dash_access', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('tasks', 'parent_task_id', 'TEXT');
  // Until this column, parent_task_id was the task that created it, set by
  // nothing else: that is what it is under from here on too.
  rawDb.transaction(() => {
    if (addColumn('tasks', 'created_by_task_id', 'TEXT')) {
      rawDb.exec(`UPDATE tasks SET created_by_task_id = parent_task_id`);
    }
  })();

  // A favourite task stays at the top of the sidebar's task list, asleep or not.
  addColumn('tasks', 'favorite', 'INTEGER NOT NULL DEFAULT 0');

  // The person's own `claude` flags for a task's session (Extra arguments).
  addColumn('tasks', 'extra_args', 'TEXT');
  // Extra folders a task's session may read and edit (`--add-dir`), as JSON.
  addColumn('tasks', 'add_dirs', 'TEXT');
  // A task's own effort (`--effort`), over Settings → Claude's default.
  addColumn('tasks', 'effort', 'TEXT');
  // The custom agent a task's session runs as (`--agent`), fixed at creation.
  addColumn('tasks', 'agent', 'TEXT');
  // A task's own env vars (JSON), and whether its session denies instead of prompting.
  addColumn('tasks', 'env', 'TEXT');
  addColumn('tasks', 'deny_instead_of_prompting', 'INTEGER NOT NULL DEFAULT 0');
  // A first prompt its task's session hasn't taken yet (schema.ts).
  addColumn('tasks', 'pending_prompt', 'TEXT');
  // When that one began to wait (schema.ts).
  addColumn('tasks', 'pending_prompt_since', 'INTEGER');
  // The session its conversation began as a copy of, and whether that is still to be made (schema.ts).
  addColumn('tasks', 'forked_from', 'TEXT');
  addColumn('tasks', 'copy_owed', 'INTEGER NOT NULL DEFAULT 0');
  // The account its conversation is in: until this column there was one.
  addColumn('tasks', 'session_home', `TEXT NOT NULL DEFAULT 'default'`);
  // The copy of its transcript a move to another account has yet to delete (schema.ts).
  addColumn('tasks', 'spare_transcript', 'TEXT');
  // Whether it is to stay, as it has more in it.
  addColumn('tasks', 'spare_stays', 'INTEGER NOT NULL DEFAULT 0');
  // Whether the person has Remote Control on for the task (schema.ts).
  addColumn('tasks', 'remote_control', 'TEXT');
  // A protected task: agents (dashctl) can't archive or delete it.
  addColumn('tasks', 'is_protected', 'INTEGER NOT NULL DEFAULT 0');
  // The sidebar tabs shown or hidden for one task (schema.ts).
  addColumn('tasks', 'sidebar_tabs', 'TEXT');
  // A task's own choice of conversation or terminal, over the setting (schema.ts).
  addColumn('tasks', 'show_conversation', 'INTEGER');
  // The artifacts the person took off a task's conversation (schema.ts).
  addColumn('tasks', 'detached_artifacts', 'TEXT');

  // Claude accounts (schema.accounts), the default one always there.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      config_dir TEXT
    );
    INSERT OR IGNORE INTO accounts (id, name) VALUES ('default', 'Default');
  `);

  // The settings kept at several levels (schema.levelValues).
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS level_values (
      scope    TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      key      TEXT NOT NULL,
      value    TEXT NOT NULL,
      PRIMARY KEY (scope, scope_id, key)
    );
  `);

  // The app's own settings, which windows kept before (schema.appSettings).
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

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

  // The PRs linked to a task beyond its branch's own (opened from its session
  // on another branch or worktree, or linked by hand), each with the PR as
  // last read (title, url, state; null until read): a merged one is never
  // asked again, and one the forge can't answer for now still shows.
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS task_prs (
      task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      provider   TEXT NOT NULL,
      number     INTEGER NOT NULL,
      title      TEXT,
      url        TEXT,
      state      TEXT,
      linked_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (task_id, provider, number)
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

  // Until this column, a task alone in its folder counted every transcript
  // there as its own. Those become its recorded sessions once, so its totals
  // and its resume stay as they were; from here on only its sessions' hooks
  // add to them.
  if (addColumn('task_sessions', 'transcript_path', 'TEXT') && transcriptsIn) {
    const alone = rawDb
      .prepare(
        `SELECT id, path, previous_path AS previousPath FROM tasks
         WHERE path IN (SELECT path FROM tasks GROUP BY path HAVING COUNT(*) = 1)`,
      )
      .all() as { id: string; path: string; previousPath: string | null }[];
    const record = rawDb.prepare(
      `INSERT INTO task_sessions (task_id, session_id, transcript_path) VALUES (?, ?, ?)
       ON CONFLICT (task_id, session_id) DO UPDATE SET transcript_path = excluded.transcript_path`,
    );
    rawDb.transaction(() => {
      for (const task of alone) {
        for (const folder of [task.previousPath, task.path]) {
          if (!folder) continue;
          for (const file of transcriptsIn(folder)) {
            record.run(task.id, path.basename(file, '.jsonl'), file);
          }
        }
      }
    })();
  }

  // Token totals per session. What a task's total held until now can't be told
  // apart here, so it moves whole to earlier_*, and a session's share leaves it
  // when the session is first read (null until then). The boot pass reads every
  // task again for that (no stamp), before a new turn is taken for a part of
  // what was counted. A session recorded from here on starts at 0, an older
  // build's too: nothing earlier counted it.
  rawDb.transaction(() => {
    if (!addColumn('task_sessions', 'total_tokens', 'INTEGER DEFAULT 0')) return;
    addColumn('task_sessions', 'total_cost_usd', 'REAL DEFAULT 0');
    addColumn('tasks', 'earlier_tokens', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('tasks', 'earlier_cost_usd', 'REAL NOT NULL DEFAULT 0');
    rawDb.exec(`
      UPDATE task_sessions SET total_tokens = NULL, total_cost_usd = NULL;
      UPDATE tasks SET earlier_tokens = total_tokens, earlier_cost_usd = total_cost_usd,
        tokens_backfilled_at = NULL;
    `);
  })();

  // A PR line draft records the PR head its lines are in, so one written before
  // the author pushed isn't posted on other code. Older drafts don't know it.
  addColumn('diff_editor_comments', 'commit_sha', 'TEXT');

  // A draft's version is a revision main counts, not its updated_at, which
  // can repeat within a millisecond. Every row there is starts at 1.
  addColumn('diff_editor_comments', 'revision', 'INTEGER NOT NULL DEFAULT 1');

  rawDb.pragma('foreign_keys = ON');
}
