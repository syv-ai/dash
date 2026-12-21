// Main's compiled modules (dist/main, after seedDatabase or the smoke run
// compiles main) for a script outside the app: tsc leaves the path aliases in
// them, so the aliases are resolved here as entry.ts resolves them.

const Module = require('node:module');
const path = require('node:path');

const mainDir = path.resolve(__dirname, '../../dist/main/main');
let aliased = false;

/** `rel`, a path under dist/main/main (`../shared/…` for shared), required with the aliases. */
function requireMain(rel) {
  if (!aliased) {
    aliased = true;
    const { resolveAlias } = require(path.join(mainDir, 'aliasResolve.js'));
    const resolveFilename = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
      return resolveFilename.call(this, resolveAlias(request, mainDir), ...rest);
    };
  }
  return require(path.join(mainDir, rel));
}

module.exports = { requireMain };
