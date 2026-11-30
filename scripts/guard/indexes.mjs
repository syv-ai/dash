// `no-orphan-index` (`pnpm lint:boundaries`): every module another layer
// imports through its index has an index.ts. A filesystem fact, not an edge,
// so dependency-cruiser cannot check it; layers.cjs names the files.

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { requiredIndexes } = createRequire(import.meta.url)('./layers.cjs');

const missing = requiredIndexes().filter(({ file }) => !file || !existsSync(join(ROOT, file)));
if (missing.length) {
  console.error('no-orphan-index: a module imported through its index has none:');
  for (const { layer, file } of missing) console.error(`  ${layer}: ${file ?? '(no folder)'}`);
  process.exit(1);
}
console.log(`no-orphan-index: ${requiredIndexes().length} indexes present.`);
