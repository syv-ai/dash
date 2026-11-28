import { app } from 'electron';
import { resolveAlias } from './aliasResolve';
import { userDataDir } from './userDataDir';

// 1. Set app name BEFORE any app.getPath() calls
app.setName('Dash');

// Also before anything reads userData: a dev run gets its own folder, and
// DASH_USER_DATA_DIR another one (userDataDir.ts).
const dataDir = userDataDir(process.env, app.isPackaged, app.getPath('appData'));
if (dataDir) app.setPath('userData', dataDir);

/** Path aliases for the main process (aliasResolve.ts): @shared/* → dist/main/shared/*, @main/* → dist/main/main/*. */
function installAliases(): void {
  const Module = require('module');
  const originalResolveFilename = Module._resolveFilename;
  Module._resolveFilename = function (
    request: string,
    parent: unknown,
    isMain: boolean,
    options: unknown,
  ) {
    return originalResolveFilename.call(
      this,
      resolveAlias(request, __dirname),
      parent,
      isMain,
      options,
    );
  };
}

// 2. One Dash per data folder (the lock lives in userData, so after it is
// set): a second instance hands off to the first (its 'second-instance',
// main.ts) and exits before boot's PATH fix spawns a login shell.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  installAliases();
  // 3. The stderr guard, the last-resort error handlers and the PATH fix (boot.ts)
  require('./boot');
  // 4. Load main process
  require('./main');
}
