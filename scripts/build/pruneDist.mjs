// Deletes what tsc compiled into dist/main from a source that no longer exists.
// tsc never removes its old output, and Node resolves a module path to a stale
// `x.js` before a folder `x/` that replaced it. Only orphans go: deleting all of
// dist/main would pull files from under a second dev instance still running.
//
//   node scripts/build/pruneDist.mjs        before `tsc -p tsconfig.main.json`

import { readdirSync, rmdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The sources a compiled file may come from, by its path under the output folder. */
function sourcesOf(rel) {
  if (rel.endsWith('.json')) return [rel];
  const base = rel.replace(/\.js(\.map)?$/, '');
  if (base === rel) return null;
  return ['.ts', '.tsx', '.mts', '.js'].map((ext) => base + ext);
}

/** Remove each compiled file in `outDir` whose source under `rootDir` is gone, then the folders left empty; returns the removed files, relative to `outDir`. */
export function pruneDist(outDir = join(ROOT, 'dist/main'), rootDir = join(ROOT, 'src')) {
  if (!existsSync(outDir)) return [];
  const removed = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        if (readdirSync(path).length === 0) rmdirSync(path);
        continue;
      }
      const rel = relative(outDir, path);
      const sources = sourcesOf(rel);
      if (sources && !sources.some((source) => existsSync(join(rootDir, source)))) {
        rmSync(path);
        removed.push(rel);
      }
    }
  };
  walk(outDir);
  return removed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) pruneDist();
