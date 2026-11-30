// The coverage floors may only rise.
//
//   node scripts/guard/ratchet.mjs [<ref>]  no floor fell since the merge base with <ref>
//   (default $RATCHET_BASE, else main)

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineRises, ratchetBase } from './baselines.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BASELINE = 'scripts/guard/baseline.json';

/** The baseline's JSON at a revision, or null when the revision lacks it. */
function baselineAt(rev) {
  try {
    return JSON.parse(
      execFileSync('git', ['show', `${rev}:${BASELINE}`], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return null;
  }
}

function main() {
  const ref = ratchetBase(process.argv[2], process.env);
  if (!ref) {
    console.log('ratchet: no commit before this push; nothing to compare with.');
    return 0;
  }
  let base;
  try {
    base = execFileSync('git', ['merge-base', 'HEAD', ref], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    console.error(`ratchet: no merge base with ${ref}; pass the branch to compare with.`);
    return 1;
  }
  const problems = baselineRises(
    baselineAt(base),
    JSON.parse(readFileSync(resolve(ROOT, BASELINE), 'utf8')),
  );
  if (problems.length) {
    console.error(`ratchet: baselines moved the wrong way since ${ref} (${base.slice(0, 8)}):`);
    for (const p of problems) console.error(`  ${p}`);
    return 1;
  }
  console.log(`ratchet: baselines hold against ${ref} (${base.slice(0, 8)}).`);
  return 0;
}

process.exit(main());
