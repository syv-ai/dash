// A fixture's database (fixture.mjs), made the way the app makes its own:
// Electron's main process, the compiled migrations and DatabaseService, the
// data folder set as entry.ts sets it. Run by seedDatabase after it compiles main:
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
  getRawDb()?.close();
  app.exit(0);
} catch (error) {
  console.error('seedDb:', error);
  app.exit(1);
}
