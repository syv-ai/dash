// A fresh data folder for a smoke run, built from scratch each time: two git
// projects (four commits and one edited file each), one task in each, the database
// made by the app's own migrations and DatabaseService (scripts/instance/seedDb.cjs), and a
// Claude Code stub, so no run needs Claude Code or touches your own data. The
// second project's remote is on GitHub (in the database only: git has no
// remote, so nothing reaches the network), its checkout on a `feature`
// branch, and a signed-out `gh` stub comes first on PATH, so its task header
// and its Pull requests tab offer to sign in (connectForge.mjs). The third's
// remote is on Azure DevOps, read through a signed-out `az` stub beside it,
// its organization at a local stand-in (fakeAdo.mjs).
//
// instance.mjs builds one and runs a dev instance on it: in a temporary folder
// for `pnpm smoke --fresh`, in <dir> for `pnpm smoke:fixture <dir>`. The
// stubs, the env and the seed are scripts/instance/fixture.mjs', which perf's
// fixture shares.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { emptyFixtureFolder, seedDatabase, writeStubs } from '../instance/fixture.mjs';

/** The second project's remote: GitHub's, so its PRs are asked of `gh`. */
const SIGNED_OUT_GITHUB_REMOTE = 'https://github.com/dash-smoke/smoke-2.git';
/** The third's: Azure DevOps', with no PAT saved, so its PRs are asked with `az`'s token. */
const AZ_ADO_REMOTE = 'https://dev.azure.com/dash-smoke/smoke-3/_git/smoke-3';
const REMOTES = { 2: SIGNED_OUT_GITHUB_REMOTE, 3: AZ_ADO_REMOTE };

/**
 * The first two tasks' models, so their headers name one, and how the stub
 * says each signs in: the first with an API key, which the header names.
 */
const TASK_SIGN_INS = [
  { model: 'opus', authMethod: 'api_key' },
  { model: 'sonnet', authMethod: 'claude.ai' },
];

/**
 * Where everything goes under `root`, and the rows to seed. Each task runs in
 * its project's own folder (no worktree) and is bound to a supervisor job the
 * stub lists, so selecting it attaches to the stub at once. The third has Dash
 * access, so its own control-API calls answer (orchestrator.mjs). Dash's
 * orchestrator is seeded too, bound to a job of its own, since the stub
 * cannot dispatch one; its folder is the one Dash gives it
 * (`ORCHESTRATOR_FOLDER_NAME`, which the fixture's test pins).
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
    ...TASK_SIGN_INS[i],
    ...(i === 2 ? { dashAccess: true } : {}),
  }));
  const userData = join(root, 'userdata');
  return {
    userData,
    claudeConfig: join(root, 'claude-config'),
    claudeBin: join(root, 'claude-stub.sh'),
    /** A folder holding the `gh` and `az` stubs, first on the instance's PATH. */
    cliDir: join(root, 'cli-stubs'),
    projects,
    tasks,
    orchestrator: {
      name: 'Orchestrator',
      path: join(userData, 'orchestrator'),
      jobId: 'smokejoborchestrator',
      sessionId: '00000009-0000-4000-8000-000000000000',
    },
  };
}

/** Each project's files: committed as they are here, then `EDITED` edited. */
const PROJECT_FILES = {
  '.gitignore': '.claude/settings.local.json\n',
  'README.md': '# Smoke project\n\nA fixture for the Dash smoke run.\n',
  'src/app.ts': 'export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n',
  'src/util.ts': 'export const answer = 41;\n',
  // A word in one file's text and no path, for the content search (search.mjs).
  'docs/search.txt': 'Search\n\nThe smoketoken sits on line three.\n',
  // An instruction file Agent's Memory lists, with a word for its search (search.mjs).
  'CLAUDE.md': '# Smoke\n\nKeep the memorytoken here.\n',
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
/** The first project's memories, enough for a list to scroll (memoryStack.mjs). */
const MEMORIES = ['feedback', 'user', 'reference', 'project'].flatMap((type) =>
  Array.from({ length: 6 }, (_, i) => ({ type, name: `${type}-${i + 1}` })),
);
const memoryFile = ({ type, name }) =>
  `---\nname: ${name}\ndescription: What ${name} says, on enough words to take a second line in the sidebar.\ntype: ${type}\n---\nText.\n`;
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
  // The first task's session scratchpad (its job's folder), with a file to
  // search for (search.mjs).
  const scratch = join(plan.claudeConfig, 'jobs', plan.tasks[0].jobId, 'tmp');
  mkdirSync(join(scratch, 'notes'), { recursive: true });
  writeFileSync(join(scratch, 'notes', 'plan.md'), 'Step one\nThe scratchtoken step\n');
  // Where Claude Code keeps a project's memory: a folder named for its path.
  const slug = plan.projects[0].path.replace(/[^a-zA-Z0-9]/g, '-');
  const memory = join(plan.claudeConfig, 'projects', slug, 'memory');
  mkdirSync(memory, { recursive: true });
  for (const entry of MEMORIES) writeFileSync(join(memory, `${entry.name}.md`), memoryFile(entry));
  writeFileSync(
    join(memory, 'MEMORY.md'),
    MEMORIES.map(({ name }) => `- [${name}](${name}.md)\n`).join(''),
  );
  writeStubs(plan);
  seedDatabase(plan);
  return plan;
}
