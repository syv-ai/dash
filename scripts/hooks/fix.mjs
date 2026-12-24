// `pnpm fix`: prettier --write, then eslint --fix, over every file the
// pre-commit check may look at: those changed since HEAD (staged or not), the
// untracked ones and, with nothing staged, HEAD's own, which an amend is checked
// by. It writes working copies only; staging stays yours.
// A whole-repo run takes about a minute cold, this one seconds.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  ESLINT,
  ESLINT_BIN,
  PRETTIER,
  PRETTIER_BIN,
  batches,
  committing,
  gitPaths,
  repoRoot,
  run,
} from './files.mjs';

async function main() {
  const root = repoRoot();
  const { present, fromHead } = committing(root);
  const files = [
    ...new Set([
      ...gitPaths(['diff', 'HEAD', '--name-only', '--diff-filter=ACMR'], root),
      ...gitPaths(['ls-files', '--others', '--exclude-standard'], root),
      // HEAD may hold a file the working tree has deleted.
      ...(fromHead ? present.filter((f) => existsSync(join(root, f))) : []),
    ]),
  ];
  const steps = [
    [PRETTIER_BIN(root), ['--write', '--log-level', 'warn'], files.filter((f) => PRETTIER.test(f))],
    [ESLINT_BIN(root), ['--fix', '--no-warn-ignored'], files.filter((f) => ESLINT.test(f))],
  ];
  let code = 0;
  for (const [bin, flags, paths] of steps) {
    for (const batch of batches(paths)) {
      const res = await run(process.execPath, [bin, ...flags, ...batch], { cwd: root });
      if (res.output.trim()) process.stdout.write(res.output);
      code ||= res.code;
    }
  }
  return code;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`pnpm fix failed to run: ${err?.stack ?? err}\n`);
    process.exit(1);
  },
);
