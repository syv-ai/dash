import { app } from 'electron';
import { resolveAlias } from './aliasResolve';
import { userDataDir } from './userDataDir';

// 1. Set app name BEFORE any app.getPath() calls
app.setName('Dash');

// Also before anything reads userData: a dev run gets its own folder, and
// DASH_USER_DATA_DIR another one (userDataDir.ts).
const dataDir = userDataDir(process.env, app.isPackaged, app.getPath('appData'));
if (dataDir) app.setPath('userData', dataDir);

// 2. Install path aliases for main process (aliasResolve.ts)
// @shared/* → dist/main/shared/*
// @main/* → dist/main/main/*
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

// 3. The stderr guard, the last-resort error handlers and the PATH fix (boot.ts)
require('./boot');

// 4. Load main process
require('./main');
