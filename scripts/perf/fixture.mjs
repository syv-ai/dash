// The perf fixture: `count` projects, each a `git clone --shared` of this
// repo's main, so file trees, branches and diffs are real, with three files
// edited for a diff; one task per project, bound to a stub job. While
// `<fixture>/busy` exists, every attached stub streams (claudeStub in
// scripts/instance/fixture.mjs).

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { emptyFixtureFolder, seedDatabase, writeStubs } from '../instance/fixture.mjs';
import { ROOT } from '../instance/process.mjs';

const EDITED = ['README.md', 'src/main/main.ts', 'src/renderer/app/AppShell.tsx'];

function perfPlan(root, count) {
  const projects = Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    name: `proj-${i + 1}`,
    path: join(root, 'projects', `proj-${i + 1}`),
    gitRemote: null,
    branch: 'main',
  }));
  const tasks = projects.map((project, i) => ({
    id: `t${i + 1}`,
    projectId: project.id,
    name: `task ${i + 1}`,
    branch: 'main',
    path: project.path,
    jobId: `perfjob${i + 1}`,
    sessionId: `${String(i + 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
  }));
  return {
    userData: join(root, 'userdata'),
    claudeConfig: join(root, 'claude-config'),
    claudeBin: join(root, 'claude-stub.sh'),
    cliDir: join(root, 'cli-stubs'),
    busyFile: join(root, 'busy'),
    projects,
    tasks,
  };
}

/** Build the fixture in `dir` (new or empty) and return its plan; compiles main. */
export function buildPerfFixture(dir, count) {
  const plan = perfPlan(emptyFixtureFolder(dir), count);
  for (const project of plan.projects) {
    execFileSync('git', ['clone', '--quiet', '--shared', '--branch', 'main', ROOT, project.path]);
    for (const file of EDITED) appendFileSync(join(project.path, file), '\n// perf edit\n');
  }
  mkdirSync(plan.claudeConfig, { recursive: true });
  writeStubs(plan);
  seedDatabase(plan);
  return plan;
}
