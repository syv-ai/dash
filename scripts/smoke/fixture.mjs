// A fresh data folder for a smoke run, built from scratch each time: two git
// projects (a commit and one edited file each), one task in each, the database
// made by the app's own migrations and DatabaseService (seedDb.cjs), and a
// Claude Code stub, so no run needs Claude Code or touches your own data.
//
//   pnpm smoke:fixture <dir>     build one in <dir> (new or empty) and print how to launch it
//
// `pnpm smoke --fresh` builds one in a temporary folder itself (instance.mjs).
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

/** The env a dev instance needs to run on `plan`'s data (DASH_DEV_URL is the launcher's). */
export function fixtureEnv(plan) {
  return {
    DASH_USER_DATA_DIR: plan.userData,
    DASH_CLAUDE_BIN: plan.claudeBin,
    // Claude Code's config root: Dash reads transcripts and jobs there, so not yours.
    CLAUDE_CONFIG_DIR: plan.claudeConfig,
  };
}

const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/** `env` as `export NAME='value'` lines, for a shell. */
export function exportLines(env) {
  return Object.entries(env)
    .map(([name, value]) => `export ${name}=${shellQuote(value)}`)
    .join('\n');
}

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

/** Each project's files: committed as they are here, then `src/app.ts` edited. */
const PROJECT_FILES = {
  '.gitignore': '.claude/settings.local.json\n',
  'README.md': '# Smoke project\n\nA fixture for the Dash smoke run.\n',
  'src/app.ts': 'export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n',
};
const EDITED = [
  'src/app.ts',
  'export function greet(name: string): string {\n  return `Hi, ${name}!`;\n}\n',
];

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
  writeFileSync(join(dir, EDITED[0]), EDITED[1]);
}

/**
 * Build the fixture in `dir` (created if missing; refused unless empty) and
 * return its plan. Compiles main first: seedDb.cjs runs the compiled DatabaseService.
 */
export function buildFixture(dir) {
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(`${dir} is not empty: a fixture starts from an empty folder`);
  }
  mkdirSync(dir, { recursive: true });
  // The paths Dash will see (macOS's /tmp is /private/tmp).
  const plan = fixturePlan(realpathSync(dir));
  for (const project of plan.projects) gitProject(project.path);
  mkdirSync(plan.claudeConfig, { recursive: true });
  writeFileSync(plan.claudeBin, claudeStub(plan));
  chmodSync(plan.claudeBin, 0o755);

  execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.main.json'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // seedDb runs as Electron's main process, for its `app`
  execFileSync(electronBin(), [join(ROOT, 'scripts/smoke/seedDb.cjs'), JSON.stringify(plan)], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  });
  return plan;
}

/** The Electron binary (the `electron` package's export, from Node). */
export const electronBin = () => createRequire(import.meta.url)('electron');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: pnpm smoke:fixture <dir>');
    process.exit(2);
  }
  const plan = buildFixture(resolve(dir));
  console.log(`
Fixture ready in ${dirname(plan.userData)}. Launch a dev instance on it, beside your own Dash:

${exportLines(fixtureEnv(plan))}
pnpm exec vite --port 3210 --strictPort &
DASH_DEV_URL=http://localhost:3210 pnpm exec electron dist/main/main/entry.js --dev --remote-debugging-port=9333 &
pnpm smoke --port 9333

Or skip all of this: pnpm smoke --fresh`);
}
