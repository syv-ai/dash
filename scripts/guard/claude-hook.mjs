// Claude Code PostToolUse hook (.claude/settings.json, through claude-hook.sh):
// after an agent's Edit or Write, run the boundary check and the guarded lint
// rules on the edited file and feed a violation back to the agent.
//
// Contract (code.claude.com/docs/en/hooks): the hook reads the event as JSON on
// stdin (`tool_input.file_path` is absolute); exit 0 is silent; exit 2 shows
// stderr to the agent, after the edit has been written.
//
// The tree is the edited file's own: the nearest ancestor holding
// .dependency-cruiser.cjs, so an agent in .claude/worktrees/<x> is checked
// against its worktree, not the main checkout.

import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ESLINT } from '../hooks/files.mjs';
import { GUARDED_PLUGINS } from './selectors.mjs';

const CONFIG = '.dependency-cruiser.cjs';
const OWN_TREE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// The lint rules an edit is checked against: the guarded ones (selectors.mjs).
// Layering is dependency-cruiser's; the rest of eslint is left to `pnpm lint`,
// so a half-finished edit (an import not yet used) stays quiet.
const guarded = (ruleId) => GUARDED_PLUGINS.some((plugin) => ruleId.startsWith(`${plugin}/`));

/** The nearest ancestor of `file` holding the boundary config, or null. */
function findRoot(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (existsSync(join(dir, CONFIG))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/** A tool from the checked tree, else from the tree this script is in. */
function fromTree(root, path) {
  return [root, OWN_TREE].map((dir) => join(dir, path)).find((p) => existsSync(p)) ?? null;
}

/**
 * One line per rule message eslint reported for `rel`, or null if none. A
 * parse error (no rule) is left to the type-check: mid-edit it is noise.
 * @param {string} rel
 * @param {{ ruleId: string | null, line: number, column: number, message: string }[]} messages
 */
export function formatLint(rel, messages) {
  const lines = messages
    .filter((m) => m.ruleId !== null)
    .map((m) => `${rel}:${m.line}:${m.column} ${m.ruleId}: ${m.message}`);
  return lines.length
    ? `Lint check failed for ${rel} (rules: scripts/guard/selectors.mjs; run \`pnpm lint\`):\n${lines.join('\n')}`
    : null;
}

/** The guarded eslint rules on one file, without type information (the rules need none). */
async function lintFile(root, rel) {
  const pkg = fromTree(root, join('node_modules', 'eslint', 'package.json'));
  if (!pkg) return `Lint hook: eslint is not installed in ${root}.`;
  if (!existsSync(join(root, 'eslint.config.mjs'))) return null;
  const { ESLint } = await import(pathToFileURL(join(dirname(pkg), 'lib', 'api.js')).href);
  const eslint = new ESLint({
    cwd: root,
    ruleFilter: ({ ruleId }) => guarded(ruleId),
    // Building the TypeScript program is most of a full lint's time.
    overrideConfig: { languageOptions: { parserOptions: { project: false } } },
  });
  if (await eslint.isPathIgnored(rel)) return null;
  const [result] = await eslint.lintFiles([rel]);
  return formatLint(rel, result?.messages ?? []);
}

/** dependency-cruiser on one file's own imports. */
function cruiseFile(root, rel) {
  const bin = fromTree(
    root,
    join('node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs'),
  );
  if (!bin)
    return Promise.resolve(`Boundary hook: dependency-cruiser is not installed in ${root}.`);
  // Depth 1: the file's own imports, which is what an edit can add. A new cycle
  // needs the whole graph and is left to `pnpm lint` and the pre-commit check.
  const args = [bin, rel, '--config', CONFIG, '--max-depth', '1', '--output-type', 'err-long'];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: root });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (status) =>
      resolve(
        status === 0
          ? null
          : `Boundary check failed for ${rel} (rules: scripts/guard/layers.cjs; run \`pnpm lint:boundaries\`):\n${out.trim()}`,
      ),
    );
  });
}

/** Checks one edited file: its imports against the layers, its code against the guarded rules. */
async function checkFile(file) {
  const root = findRoot(file);
  if (!root || !ESLINT.test(file) || !existsSync(file)) return null;
  const rel = relative(root, file).split(sep).join('/');
  // The layers are src/'s (`pnpm lint:boundaries` cruises src alone); which
  // files eslint takes is its config's call, as in `pnpm lint`.
  const checks = [
    ...(rel.startsWith('src/') ? [['Boundary', cruiseFile(root, rel)]] : []),
    ['Lint', lintFile(root, rel)],
  ];
  // In parallel: dependency-cruiser is a child process, eslint runs here. A
  // checker that crashes (a tree without node_modules, a broken config) is one
  // line, and the other's report still prints.
  const settled = await Promise.allSettled(checks.map(([, check]) => check));
  const reports = settled.map((s, i) =>
    s.status === 'fulfilled'
      ? s.value
      : `${checks[i][0]} hook could not run: ${s.reason?.message ?? s.reason}`,
  );
  return reports.filter(Boolean).join('\n\n') || null;
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const file = JSON.parse(input || '{}').tool_input?.file_path;
  if (typeof file !== 'string') return 0;
  const report = await checkFile(file);
  if (!report) return 0;
  process.stderr.write(`${report}\n`);
  return 2;
}

// Run as the hook, not when a test imports formatLint. realpath: the hook may
// be started through a symlink.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`Guard hook failed: ${err?.stack ?? err}\n`);
      process.exit(2);
    },
  );
}
