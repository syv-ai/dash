import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { resolveAlias } from './aliasResolve';
import { canonicalDir, dataFolder, lockHeldMessage } from './userDataDir';
import { realData, setRealData } from './utils/realData';

// 1. Set app name BEFORE any app.getPath() calls
app.setName('Dash');

// Also before anything reads userData: a dev run gets its own folder, unless
// --real-data, and DASH_USER_DATA_DIR another one (userDataDir.ts).
const folder = dataFolder({
  argv: process.argv,
  env: process.env,
  isPackaged: app.isPackaged,
  appData: app.getPath('appData'),
  hasDb: (dir) => fs.existsSync(path.join(dir, 'app.db')),
  canonical: (dir) => canonicalDir(dir),
});
if (!('refusal' in folder)) {
  if (folder.dir) app.setPath('userData', folder.dir);
  setRealData(folder.realData);
}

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
// set): a second instance exits before boot's PATH fix spawns a login shell.
// A packaged one hands off to the first (its 'second-instance', main.ts); a
// dev run says why it stopped. The lock is per folder, so it is what keeps two
// Dashes off one database, control socket and hook port.
// A refusal comes first: the lock would create the folder it refused.
if ('refusal' in folder) {
  console.error(`[dash] ${folder.refusal}`);
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  const message = lockHeldMessage(app.isPackaged, realData(), app.getPath('userData'));
  if (message) console.error(`[dash] ${message}`);
  app.exit(message ? 1 : 0);
} else {
  installAliases();
  // 3. The guard on stdout and stderr, the last-resort error handlers and the PATH fix (boot.ts)
  require('./boot');
  // 4. Load main process
  require('./main');
}
