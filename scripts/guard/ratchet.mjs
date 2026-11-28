// Count ratchets against scripts/guard/baseline.json.
//
//   node scripts/guard/ratchet.mjs tests           tests that did not fail (from .cache/vitest.json) may not drop
//   node scripts/guard/ratchet.mjs lint [--update] [--sites]  the counted renderer rules (selectors.mjs) may not rise
//   node scripts/guard/ratchet.mjs baselines [<ref>]  no baseline moved the wrong way since the merge base with <ref> (main)
//
// A lint count that rises fails; one that falls asks you to lower the baseline,
// which `--update` does (and only ever downward). The test count only goes up.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineRises } from './baselines.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BASELINE = resolve(ROOT, 'scripts/guard/baseline.json');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeBaseline = (baseline) =>
  writeFileSync(BASELINE, `${JSON.stringify(baseline, null, 2)}\n`);

function tests() {
  const report = resolve(ROOT, '.cache/vitest.json');
  // Not failed, rather than passed: a test skipped on one platform (the
  // hook's shell tests on Windows) still counts, so the floor holds on all three.
  let passed;
  try {
    const r = readJson(report);
    passed = r.numTotalTests - r.numFailedTests;
  } catch {
    console.error(`ratchet: no test report at ${report}; run \`pnpm verify\`.`);
    return 1;
  }
  const floor = readJson(BASELINE).tests;
  if (passed < floor) {
    console.error(`ratchet: tests ${passed} < ${floor} (baseline). A test was lost.`);
    return 1;
  }
  if (passed > floor)
    console.log(`ratchet: tests ${passed} > ${floor}: raise the baseline to ${passed}.`);
  else console.log(`ratchet: tests ${passed} (baseline).`);
  return 0;
}

/** Files that differ from HEAD (staged, unstaged or new), repo-relative. */
function changedFiles() {
  const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return new Set(
    out
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(3).split(' -> ').pop()),
  );
}

/** Counts per rule name, and the sites behind each count. */
async function countLint() {
  const { ESLint } = await import('eslint');
  const { COUNTED } = await import('./selectors.mjs');
  const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: 'eslint.ratchet.config.mjs' });
  const results = await eslint.lintFiles(['src/renderer']);
  const counts = Object.fromEntries(Object.keys(COUNTED).map((name) => [name, 0]));
  const sites = Object.fromEntries(Object.keys(COUNTED).map((name) => [name, []]));
  for (const result of results) {
    for (const m of result.messages) {
      const name = m.ruleId?.startsWith('ratchet/') ? m.ruleId.slice('ratchet/'.length) : null;
      if (!name || !(name in counts)) continue;
      counts[name] += 1;
      sites[name].push(`${result.filePath.slice(ROOT.length + 1)}:${m.line}`);
    }
  }
  return { counts, sites };
}

async function lint() {
  const update = process.argv.includes('--update');
  const { counts, sites } = await countLint();
  const baseline = readJson(BASELINE);
  const known = baseline.lint ?? {};
  let failed = false;
  for (const [name, n] of Object.entries(counts)) {
    const floor = known[name];
    if (floor === undefined || n > floor) {
      if (floor === undefined && update) continue;
      failed = true;
      const all = process.argv.includes('--sites');
      const changed = all ? null : changedFiles();
      const shown = sites[name].filter((s) => all || changed.has(s.slice(0, s.lastIndexOf(':'))));
      console.error(`ratchet: ${name}: ${n} > ${floor ?? 'no baseline'}.`);
      console.error(all ? '  Every site:' : '  Sites in changed files (--sites lists all):');
      for (const site of shown) console.error(`  ${site}`);
    } else if (n < floor) {
      console.log(
        update
          ? `ratchet: ${name}: ${floor} → ${n}.`
          : `ratchet: ${name}: ${n} < ${floor}: lower the baseline (\`node scripts/guard/ratchet.mjs lint --update\`).`,
      );
    } else console.log(`ratchet: ${name}: ${n} (baseline).`);
  }
  if (update && !failed) {
    const lowered = Object.fromEntries(
      Object.entries(counts).map(([name, n]) => [name, Math.min(n, known[name] ?? n)]),
    );
    writeBaseline({ ...baseline, lint: lowered });
  }
  return failed ? 1 : 0;
}

const KNOWN = '.dependency-cruiser-known-violations.json';

/** A file's JSON at a revision, or null when the revision lacks it. */
function jsonAt(rev, file) {
  try {
    return JSON.parse(
      execFileSync('git', ['show', `${rev}:${file}`], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return null;
  }
}

function baselines() {
  const ref = process.argv[3] ?? 'main';
  let base;
  try {
    base = execFileSync('git', ['merge-base', 'HEAD', ref], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    console.error(`ratchet: no merge base with ${ref}; pass the branch to compare with.`);
    return 1;
  }
  const problems = baselineRises(
    { baseline: jsonAt(base, 'scripts/guard/baseline.json'), known: jsonAt(base, KNOWN) },
    { baseline: readJson(BASELINE), known: readJson(resolve(ROOT, KNOWN)) },
  );
  if (problems.length) {
    console.error(`ratchet: baselines moved the wrong way since ${ref} (${base.slice(0, 8)}):`);
    for (const p of problems) console.error(`  ${p}`);
    return 1;
  }
  console.log(`ratchet: baselines hold against ${ref} (${base.slice(0, 8)}).`);
  return 0;
}

const commands = { tests, lint, baselines };
const command = commands[process.argv[2]];
if (!command) {
  console.error(`usage: node scripts/guard/ratchet.mjs <${Object.keys(commands).join('|')}>`);
  process.exit(2);
}
process.exit(await command());
