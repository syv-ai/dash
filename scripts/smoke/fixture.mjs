// A fresh data folder for a smoke run, built from scratch each time: two git
// projects (four commits and one edited file each), one task in each, the database
// made by the app's own migrations and DatabaseService (seedDb.cjs), and a
// Claude Code stub, so no run needs Claude Code or touches your own data.
//
// instance.mjs builds one and runs a dev instance on it: in a temporary folder
// for `pnpm smoke --fresh`, in <dir> for `pnpm smoke:fixture <dir>`.
// The stub is a bash script: macOS and Linux.

import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** What the stub answers to `claude --version`: at or past MIN_CLAUDE_VERSION (claudeCli.ts). */
export const STUB_CLAUDE_VERSION = '2.1.332';

/**
 * Where everything goes under `root`, and the rows to seed. Each task runs in
 * its project's own folder (no worktree) and is bound to a supervisor job the
 * stub lists, so selecting it attaches to the stub at once.
 */
export function fixturePlan(root) {
  const projects = [1, 2].map((n) => ({
    id: `p${n}`,
    name: `smoke-${n}`,
    path: join(root, 'projects', `smoke-${n}`),
  }));
  const tasks = projects.map((project, i) => ({
    id: `t${i + 1}`,
    projectId: project.id,
    name: `task ${i + 1}`,
    branch: 'main',
    path: project.path,
    jobId: `smokejob${i + 1}`,
    sessionId: `0000000${i + 1}-0000-4000-8000-000000000000`,
  }));
  return {
    userData: join(root, 'userdata'),
    claudeConfig: join(root, 'claude-config'),
    claudeBin: join(root, 'claude-stub.sh'),
    projects,
    tasks,
  };
}

/**
 * `env` without what would point a fixture's Electron at the caller's own Dash
 * or Claude Code session (a Dash task's DASH_CONTROL_DIR, DASH_TOKEN, …), or
 * run it as plain Node (ELECTRON_RUN_AS_NODE).
 */
const withoutCaller = (env) =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !name.startsWith('DASH_') &&
        name !== 'CLAUDE_CODE_PLUGIN_CACHE_DIR' &&
        name !== 'CLAUDE_CODE_PROJECT_DIR_NAME' &&
        name !== 'ELECTRON_RUN_AS_NODE',
    ),
  );

/** The env a dev instance runs on `plan`'s data with: `base` (the caller's) less the caller's own, then the fixture's. */
export function fixtureEnv(plan, devUrl, base = process.env) {
  return {
    ...withoutCaller(base),
    DASH_USER_DATA_DIR: plan.userData,
    DASH_CLAUDE_BIN: plan.claudeBin,
    DASH_DEV_URL: devUrl,
    // Claude Code's config root: Dash reads transcripts and jobs there, so not yours.
    CLAUDE_CONFIG_DIR: plan.claudeConfig,
  };
}

const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/**
 * A `claude` that answers what Dash asks of it: `--version`, `agents --json`
 * (the plan's jobs, idle), `attach <job>` (a prompt that waits), and exit 0
 * for the rest (stop, rm, respawn).
 */
export function claudeStub(plan) {
  const jobs = plan.tasks.map((task) => ({
    id: task.jobId,
    sessionId: task.sessionId,
    name: task.name,
    cwd: task.path,
    kind: 'background',
    status: 'idle',
  }));
  return `#!/bin/bash
# Claude Code stub for a Dash smoke run (scripts/smoke/fixture.mjs).
case "$1" in
  --version) echo '${STUB_CLAUDE_VERSION} (Claude Code)' ;;
  agents) echo ${shellQuote(JSON.stringify(jobs))} ;;
  attach)
    printf '\\e[?2004h\\e[2J\\e[H✻ Claude Code stub (%s)\\r\\n> ' "$2"
    while true; do sleep 60; done ;;
  *) exit 0 ;;
esac
`;
}

/** Each project's files: committed as they are here, then `EDITED` edited. */
const PROJECT_FILES = {
  '.gitignore': '.claude/settings.local.json\n',
  'README.md': '# Smoke project\n\nA fixture for the Dash smoke run.\n',
  'src/app.ts': 'export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n',
  'src/util.ts': 'export const answer = 41;\n',
  // A folder of more rows than the Files tree's window holds open, so End
  // has a row to scroll to (treeFocus.mjs).
  ...Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [`many/file-${String(i + 1).padStart(2, '0')}.md`, '']),
  ),
};
/** The user's Claude Code commands, so New task's `/` list has rows (Dash adds its own skills beside them). */
const USER_COMMANDS = {
  'commands/fix-issue.md': '---\ndescription: Fix a GitHub issue\n---\nFix issue $ARGUMENTS.\n',
  'commands/write-tests.md': '---\ndescription: Write tests for a file\n---\nWrite tests.\n',
};
/** Two changed files in one folder, so staging the first leaves the second
 *  at its place (treeFocus.mjs). */
const EDITED = {
  'src/app.ts': 'export function greet(name: string): string {\n  return `Hi, ${name}!`;\n}\n',
  'src/util.ts': 'export const answer = 42;\n',
};

function gitProject(dir) {
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Dash smoke', '-c', 'user.email=smoke@localhost', ...args],
      { cwd: dir, stdio: 'ignore' },
    );
  for (const [file, text] of Object.entries(PROJECT_FILES)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  git('init', '--quiet', '--initial-branch=main');
  git('add', '.');
  git('commit', '--quiet', '-m', 'Initial commit');
  // A few more, so the commit graph has rows to move along (commitGraph.mjs).
  mkdirSync(join(dir, 'notes'));
  for (const n of [1, 2, 3]) {
    writeFileSync(join(dir, 'notes', `${n}.md`), `Note ${n}\n`);
    git('add', '.');
    git('commit', '--quiet', '-m', `Add note ${n}`);
  }
  for (const [file, text] of Object.entries(EDITED)) writeFileSync(join(dir, file), text);
}

/**
 * Build the fixture in `dir` (created if missing; refused unless empty) and
 * return its plan. Compiles main first: seedDb.cjs runs the compiled DatabaseService.
 */
export function buildFixture(dir) {
  if (process.platform === 'win32') {
    throw new Error('smoke fixture: macOS and Linux only (the Claude Code stub is bash)');
  }
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(`${dir} is not empty: a fixture starts from an empty folder`);
  }
  mkdirSync(dir, { recursive: true });
  // The paths Dash will see (macOS's /tmp is /private/tmp).
  const plan = fixturePlan(realpathSync(dir));
  for (const project of plan.projects) gitProject(project.path);
  // The user's slash commands, for New task's `/` list (suggestions.mjs).
  for (const [file, text] of Object.entries(USER_COMMANDS)) {
    mkdirSync(dirname(join(plan.claudeConfig, file)), { recursive: true });
    writeFileSync(join(plan.claudeConfig, file), text);
  }
  writeFileSync(plan.claudeBin, claudeStub(plan));
  chmodSync(plan.claudeBin, 0o755);

  execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.main.json'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  // seedDb runs as Electron's main process, for its `app`.
  execFileSync(electronBin(), [join(ROOT, 'scripts/smoke/seedDb.cjs'), JSON.stringify(plan)], {
    cwd: ROOT,
    env: withoutCaller(process.env),
    stdio: 'inherit',
  });
  return plan;
}

/** The Electron binary (the `electron` package's export, from Node). */
export const electronBin = () => createRequire(import.meta.url)('electron');
