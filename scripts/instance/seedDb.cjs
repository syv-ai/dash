// A fixture's database (fixture.mjs), made the way the app makes its own:
// Electron's main process, the compiled migrations and DatabaseService, the
// data folder set as entry.ts sets it. A plan's `orchestrator` is seeded under
// Dash's fixed ids, in rows its boot-time setup takes as they are. Run by
// seedDatabase after it compiles main:
//
//   electron scripts/instance/seedDb.cjs '<the fixture's plan as JSON>'

const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { app } = require('electron');

const plan = JSON.parse(process.argv.at(-1));
app.dock?.hide();
app.setPath('userData', plan.userData);

// The path aliases, as entry.ts installs them.
const mainDir = path.resolve(__dirname, '../../dist/main/main');
const { resolveAlias } = require(path.join(mainDir, 'aliasResolve.js'));
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, resolveAlias(request, mainDir), ...rest);
};

const { databaseService } = require(path.join(mainDir, 'db/DatabaseService.js'));
const { getRawDb } = require(path.join(mainDir, 'db/client.js'));
const { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } = require(
  path.join(mainDir, '../shared/orchestrator.js'),
);

/** Dash's orchestrator, bound to the plan's job for it. */
function seedOrchestrator({ name, path: folder, jobId, sessionId }) {
  fs.mkdirSync(folder, { recursive: true });
  databaseService.saveProject({
    id: ORCHESTRATOR_PROJECT_ID,
    name,
    path: folder,
    isGitRepo: false,
  });
  databaseService.saveTask({
    id: ORCHESTRATOR_TASK_ID,
    projectId: ORCHESTRATOR_PROJECT_ID,
    name,
    branch: '',
    path: folder,
    useWorktree: false,
    dashAccess: true,
    protected: true,
  });
  databaseService.setTaskSession(ORCHESTRATOR_TASK_ID, { jobId, sessionId });
}

try {
  databaseService.initialize({
    hasGit: (dir) => fs.existsSync(path.join(dir, '.git')),
    watches: { syncMemoryWatches() {}, syncGitPresenceWatches() {} },
  });
  for (const project of plan.projects) {
    databaseService.saveProject({ ...project, gitBranch: 'main', baseRef: 'main' });
  }
  for (const { jobId, sessionId, authMethod: _stubOnly, ...task } of plan.tasks) {
    databaseService.saveTask({ ...task, useWorktree: false });
    databaseService.setTaskSession(task.id, { jobId, sessionId });
  }
  if (plan.orchestrator) seedOrchestrator(plan.orchestrator);
  getRawDb()?.close();
  app.exit(0);
} catch (error) {
  console.error('seedDb:', error);
  app.exit(1);
}
