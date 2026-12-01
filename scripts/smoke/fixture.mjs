// A fresh data folder for a smoke run, built from scratch each time: two git
// projects (four commits and one edited file each), one task in each, the database
// made by the app's own migrations and DatabaseService (seedDb.cjs), and a
// Claude Code stub, so no run needs Claude Code or touches your own data. The
// second project's remote is on GitHub (in the database only: git has no
// remote, so nothing reaches the network), its checkout on a `feature`
// branch, and a signed-out `gh` stub comes first on PATH, so its task header
// and its Pull requests tab offer to sign in (connectForge.mjs). The third's
// remote is on Azure DevOps, read through a signed-out `az` stub beside it,
// its organization at a local stand-in (fakeAdo.mjs).
//
// instance.mjs builds one and runs a dev instance on it: in a temporary folder
// for `pnpm smoke --fresh`, in <dir> for `pnpm smoke:fixture <dir>`. The perf
// fixture (scripts/perf/fixture.mjs) is built from the same stubs and seed.
// The stubs are bash scripts: macOS and Linux.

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
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAKE_ADO_TOKEN } from './fakeAdo.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The second project's remote: GitHub's, so its PRs are asked of `gh`. */
const SIGNED_OUT_GITHUB_REMOTE = 'https://github.com/dash-smoke/smoke-2.git';
/** The third's: Azure DevOps', with no PAT saved, so its PRs are asked with `az`'s token. */
const AZ_ADO_REMOTE = 'https://dev.azure.com/dash-smoke/smoke-3/_git/smoke-3';
const REMOTES = { 2: SIGNED_OUT_GITHUB_REMOTE, 3: AZ_ADO_REMOTE };

/** What the stub answers to `claude --version`: at or past MIN_CLAUDE_VERSION (claudeCli.ts). */
export const STUB_CLAUDE_VERSION = '2.1.332';

/**
 * Where everything goes under `root`, and the rows to seed. Each task runs in
 * its project's own folder (no worktree) and is bound to a supervisor job the
 * stub lists, so selecting it attaches to the stub at once.
 */
export function fixturePlan(root) {
  const projects = [1, 2, 3].map((n) => ({
    id: `p${n}`,
    name: `smoke-${n}`,
    path: join(root, 'projects', `smoke-${n}`),
    gitRemote: REMOTES[n] ?? null,
    // Off the default branch, so its task's PRs are looked up.
    branch: REMOTES[n] ? 'feature' : 'main',
  }));
  const tasks = projects.map((project, i) => ({
    id: `t${i + 1}`,
    projectId: project.id,
    name: `task ${i + 1}`,
    branch: project.branch,
    path: project.path,
    jobId: `smokejob${i + 1}`,
    sessionId: `0000000${i + 1}-0000-4000-8000-000000000000`,
  }));
  return {
    userData: join(root, 'userdata'),
    claudeConfig: join(root, 'claude-config'),
    claudeBin: join(root, 'claude-stub.sh'),
    /** A folder holding the `gh` and `az` stubs, first on the instance's PATH. */
    cliDir: join(root, 'cli-stubs'),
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

/** The env a dev instance runs on `plan`'s data with: `base` (the caller's)
 *  less the caller's own, then the fixture's; `adoOrigin` the stand-in Azure DevOps'. */
export function fixtureEnv(plan, devUrl, adoOrigin, base = process.env) {
  return {
    ...withoutCaller(base),
    // Ahead of yours: the instance's gh and az are the stubs, never your logins.
    PATH: [plan.cliDir, base.PATH].filter(Boolean).join(delimiter),
    // Dash keeps this PATH as given instead of putting the login shell's
    // ahead of the stubs (main's `launchEnv`).
    DASH_SKIP_SHELL_ENV: '1',
    DASH_ADO_ORIGIN: adoOrigin,
    DASH_USER_DATA_DIR: plan.userData,
    DASH_CLAUDE_BIN: plan.claudeBin,
    DASH_DEV_URL: devUrl,
    // Links open no app; `dash-smoke:` has one to name (main's linkOpenerDeps).
    DASH_LINKS_DRY_RUN: '1',
    // Claude Code's config root: Dash reads transcripts and jobs there, so not yours.
    CLAUDE_CONFIG_DIR: plan.claudeConfig,
  };
}

const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/**
 * What an attached stub does: wait; or, given `busyFile` (the perf fixture's,
 * scripts/perf/fixture.mjs), stream a spinner and a line every 300 ms while
 * that file exists, as a working agent's terminal does.
 */
const attachLoop = (busyFile) =>
  busyFile
    ? `while true; do
      if [ -f ${shellQuote(busyFile)} ]; then
        for k in 1 2 3; do printf '\\e[s\\e[999;1H\\e[2K\\e[38;5;214m✢ Thinking… (%ss · ↓ %s tokens)\\e[0m\\e[u' $SECONDS $RANDOM; sleep 0.1; done
        printf '\\e[32m⏺\\e[0m Read(src/file%s.ts) \\e[2m%s lines\\e[0m lorem ipsum dolor sit amet\\r\\n' $RANDOM $RANDOM
      else sleep 1; fi
    done`
    : 'while true; do sleep 60; done';

/**
 * A `claude` that answers what Dash asks of it: `--version`, `agents --json`
 * (the plan's jobs, idle), `attach <job>` (a prompt that waits, or streams
 * while `plan.busyFile` exists), and exit 0 for the rest (stop, rm, respawn).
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
    ${attachLoop(plan.busyFile)} ;;
  *) exit 0 ;;
esac
`;
}

/** The file beside the `gh` stub that signs it in (`connectForge.mjs`). */
export const GH_SIGNED_IN_FLAG = 'signed-in';

/**
 * The GitHub CLI as Dash meets it. With no login (no `signed-in` file beside
 * it): `gh auth token` and `gh auth status` exit 1, and so does every read,
 * saying how to sign in. Signed in: `gh pr list` lists open PR #7 at the
 * checkout's HEAD, a GraphQL listing finds none, and the rest exits 0.
 */
export const GH_STUB = `#!/bin/bash
# The GitHub CLI for a Dash smoke run (scripts/smoke/fixture.mjs).
if [ ! -f "$(dirname "$0")/${GH_SIGNED_IN_FLAG}" ]; then
  echo 'To get started with GitHub CLI, please run:  gh auth login' >&2
  exit 1
fi
case "$1 $2" in
  'pr list')
    printf '[{"number":7,"title":"Smoke PR","url":"https://github.com/dash-smoke/smoke-2/pull/7","state":"OPEN","headRefOid":"%s","statusCheckRollup":[]}]\\n' "$(git rev-parse HEAD 2>/dev/null)" ;;
  'api graphql')
    echo '{"data":{"viewer":{"login":"smoke"},"repository":{"pullRequests":{"nodes":[]}}}}' ;;
  *) exit 0 ;;
esac
`;

/** The file beside the `az` stub that signs it in (`connectForge.mjs`). */
export const AZ_SIGNED_IN_FLAG = 'az-signed-in';

/**
 * The Azure CLI as Dash meets it. With no login (no `az-signed-in` file
 * beside it): every command exits 1, saying how to sign in. Signed in:
 * `account get-access-token` prints the token the stand-in Azure DevOps
 * takes (fakeAdo.mjs), an hour from expiry.
 */
export const AZ_STUB = `#!/bin/bash
# The Azure CLI for a Dash smoke run (scripts/smoke/fixture.mjs).
if [ ! -f "$(dirname "$0")/${AZ_SIGNED_IN_FLAG}" ]; then
  echo "ERROR: Please run 'az login' to setup account." >&2
  exit 1
fi
case "$1 $2" in
  'account get-access-token')
    printf '{"accessToken":"${FAKE_ADO_TOKEN}","expires_on":%s,"tokenType":"Bearer"}\\n' "$(( $(date +%s) + 3600 ))" ;;
  *) exit 0 ;;
esac
`;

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

function gitProject(dir, branch) {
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
  if (branch !== 'main') git('switch', '--quiet', '-c', branch);
  for (const [file, text] of Object.entries(EDITED)) writeFileSync(join(dir, file), text);
}

/**
 * Create `dir`, or refuse it unless empty, and return its real path: the
 * paths Dash will see (macOS's /tmp is /private/tmp).
 */
export function emptyFixtureFolder(dir) {
  if (process.platform === 'win32') {
    throw new Error('fixture: macOS and Linux only (the Claude Code stub is bash)');
  }
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(`${dir} is not empty: a fixture starts from an empty folder`);
  }
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

/** Write the plan's `claude` stub, and the `gh` and `az` stubs in its CLI folder. */
export function writeStubs(plan) {
  writeFileSync(plan.claudeBin, claudeStub(plan));
  chmodSync(plan.claudeBin, 0o755);
  mkdirSync(plan.cliDir, { recursive: true });
  for (const [name, stub] of [
    ['gh', GH_STUB],
    ['az', AZ_STUB],
  ]) {
    writeFileSync(join(plan.cliDir, name), stub);
    chmodSync(join(plan.cliDir, name), 0o755);
  }
}

/** Compile main into dist/main, which an instance and seedDb.cjs run. */
export function buildMain() {
  execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.main.json'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

/** The plan's database, made by compiled main's DatabaseService (seedDb.cjs). */
export function seedDatabase(plan) {
  buildMain();
  // seedDb runs as Electron's main process, for its `app`.
  execFileSync(electronBin(), [join(ROOT, 'scripts/smoke/seedDb.cjs'), JSON.stringify(plan)], {
    cwd: ROOT,
    env: withoutCaller(process.env),
    stdio: 'inherit',
  });
}

/**
 * Build the fixture in `dir` (created if missing; refused unless empty) and
 * return its plan. Compiles main first: seedDb.cjs runs the compiled DatabaseService.
 */
export function buildFixture(dir) {
  const plan = fixturePlan(emptyFixtureFolder(dir));
  for (const project of plan.projects) gitProject(project.path, project.branch);
  // The user's slash commands, for New task's `/` list (suggestions.mjs).
  for (const [file, text] of Object.entries(USER_COMMANDS)) {
    mkdirSync(dirname(join(plan.claudeConfig, file)), { recursive: true });
    writeFileSync(join(plan.claudeConfig, file), text);
  }
  writeStubs(plan);
  seedDatabase(plan);
  return plan;
}

/** The Electron binary (the `electron` package's export, from Node). */
export const electronBin = () => createRequire(import.meta.url)('electron');
