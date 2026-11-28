// Claude Code PostToolUse hook (.claude/settings.json, through claude-hook.sh):
// after an agent's Edit or Write, run the boundary check on the edited file and
// feed a new violation back to the agent. Known violations (the baseline) pass.
//
// Contract (code.claude.com/docs/en/hooks): the hook reads the event as JSON on
// stdin (`tool_input.file_path` is absolute); exit 0 is silent; exit 2 shows
// stderr to the agent, after the edit has been written.
//
// The tree is the edited file's own: the nearest ancestor holding
// .dependency-cruiser.cjs, so an agent in .claude/worktrees/<x> is checked
// against its worktree, not the main checkout.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CONFIG = '.dependency-cruiser.cjs';
const CODE = /\.[cm]?[jt]sx?$/;

/** The nearest ancestor of `file` holding the boundary config, or null. */
export function findRoot(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (existsSync(join(dir, CONFIG))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

const BIN = join('node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs');

/** dependency-cruiser from the checked tree, else from the tree this script is in. */
function cruiserBin(root) {
  const own = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  return [root, own].map((dir) => join(dir, BIN)).find((bin) => existsSync(bin)) ?? null;
}

/** Checks one edited file's imports against the boundary rules and the baseline. */
export function checkFile(file) {
  const root = findRoot(file);
  if (!root || !CODE.test(file)) return { ok: true };
  const rel = relative(root, file).split(sep).join('/');
  if (!rel.startsWith('src/') || !existsSync(file)) return { ok: true };
  const bin = cruiserBin(root);
  if (!bin)
    return { ok: false, message: `Boundary hook: dependency-cruiser is not installed in ${root}.` };
  // Depth 1: the file's own imports, which is what an edit can add. A new cycle
  // needs the whole graph and is left to `pnpm lint` and the pre-commit check.
  const run = spawnSync(
    process.execPath,
    [
      bin,
      rel,
      '--config',
      CONFIG,
      '--ignore-known',
      '--max-depth',
      '1',
      '--no-cache',
      '--output-type',
      'err-long',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (run.status === 0) return { ok: true };
  // A one-file run sees the rest of the baseline as stale; that note is noise here.
  const out = `${run.stdout}${run.stderr}`
    .split('\n')
    .filter((line) => !line.startsWith('‼'))
    .join('\n')
    .trim();
  return {
    ok: false,
    message: `Boundary check failed for ${rel} (rules: scripts/guard/layers.cjs; run \`pnpm lint:boundaries\`):\n${out}`,
  };
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const file = JSON.parse(input || '{}').tool_input?.file_path;
  if (typeof file !== 'string') return 0;
  const result = checkFile(file);
  if (result.ok) return 0;
  process.stderr.write(`${result.message}\n`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`Boundary hook failed: ${err?.stack ?? err}\n`);
      process.exit(2);
    },
  );
}
