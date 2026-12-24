// What the pre-commit check (preCommit.mjs) and `pnpm fix` (fix.mjs) share,
// and the agent hook (guard/claude-hook.mjs) for which files eslint takes:
// which files each tool takes, what a commit changes, how to read git's file lists,
// and how to run a tool without a shell on macOS, Linux and Windows alike.

import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

/** The files prettier formats. */
export const PRETTIER = /\.(ts|tsx|js|mjs|cjs|json|md|css)$/;
/**
 * The files handed to eslint, which lints those its config doesn't ignore
 * (eslint.config.mjs owns the roots and kinds; `--no-warn-ignored` skips the rest).
 */
export const ESLINT = /\.[cm]?[jt]sx?$/;
/** TypeScript files: a change to one runs the whole-project checks. */
export const TYPESCRIPT = /\.tsx?$/;

/** The paths in git's `-z` output (NUL-terminated). */
export function splitZ(out) {
  return out.split('\0').filter(Boolean);
}

/**
 * Batches of paths whose joined length stays under `budget`, so one call never
 * outgrows Windows' 32k-character command line.
 */
export function batches(paths, budget = 8000) {
  const out = [];
  let batch = [];
  let size = 0;
  for (const p of paths) {
    if (batch.length && size + p.length + 1 > budget) {
      out.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(p);
    size += p.length + 1;
  }
  if (batch.length) out.push(batch);
  return out;
}

/** git's stdout as a Buffer; throws on a non-zero exit. */
export function git(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'buffer', maxBuffer: 1 << 30 });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}

/** The paths a git listing names, e.g. `gitPaths(['diff', '--name-only'], root)`. */
export const gitPaths = (args, cwd) => splitZ(git([...args, '-z'], cwd).toString());

export const repoRoot = () => git(['rev-parse', '--show-toplevel']).toString().trim();

/** What the pre-commit check looks at: the staged paths, or with none HEAD's own (`fromHead`). */
export function committing(root) {
  const list = (args) => ({
    changed: gitPaths([...args, '--name-only'], root),
    present: gitPaths([...args, '--name-only', '--diff-filter=ACMR'], root),
  });
  const staged = list(['diff', '--cached']);
  if (staged.changed.length) return { ...staged, fromHead: false };
  return { ...list(['diff-tree', '--root', '--no-commit-id', '-r', 'HEAD']), fromHead: true };
}

/** `node <bin>` for prettier and eslint from the repo's node_modules. */
export const PRETTIER_BIN = (root) => join(root, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
export const ESLINT_BIN = (root) => join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');

/** Runs a command without a shell; resolves to its exit code and combined output. */
export function run(cmd, args, { cwd, input, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, shell: false });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', (err) => resolve({ code: 1, output: String(err) }));
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
    child.stdin.end(input);
  });
}
