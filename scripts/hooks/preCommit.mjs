// The pre-commit hook (./pre-commit): checks what is being committed and
// refuses the commit on a problem. It only reads: it never writes a file, never
// touches the index and never uses git stash (the stash stack is shared by every
// worktree, so a backup there can be applied or dropped by the wrong one).
// Fixing is a separate step: `pnpm fix` (fix.mjs).
//
// Per file, the staged content is what's checked: prettier and eslint (no --fix;
// warnings pass) on the files in files.mjs. A fully staged file is checked at its
// path (one batched call per tool); a partially staged one, whose working copy
// also holds unstaged changes, is checked from its index blob (`git show :<path>`)
// through stdin.
//
// The whole-project checks (`pnpm type-check`, `pnpm lint:boundaries`) run
// whenever a TypeScript file changes. They see the WORKING TREE, unstaged and
// untracked files included, not the commit's snapshot; so do eslint's type-aware
// rules, which read the other files from disk. `pnpm verify` is the real gate.
//
// With nothing staged (an amend that keeps HEAD's content, a reword in
// `rebase -i`, `--allow-empty`) HEAD's own files are checked. An amend with
// something staged can't be told from a new commit, as git passes the hook
// nothing, so there only what is staged is.
//
// Every process is spawned without a shell. pnpm runs from npm_execpath, which
// pnpm sets for `pnpm exec`, so the hook runs this script through it.

import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  ESLINT,
  ESLINT_BIN,
  PRETTIER,
  PRETTIER_BIN,
  TYPESCRIPT,
  batches,
  git,
  gitPaths,
  repoRoot,
  run,
} from './files.mjs';

/**
 * What each tool checks, split by how: `paths` are fully staged files, checked
 * where they lie; `stdin` are partially staged ones (also in `unstaged`), checked
 * from the index.
 */
export function planChecks(staged, unstaged) {
  const partial = new Set(unstaged);
  const split = (files) => ({
    paths: files.filter((f) => !partial.has(f)),
    stdin: files.filter((f) => partial.has(f)),
  });
  return {
    prettier: split(staged.filter((f) => PRETTIER.test(f))),
    eslint: split(staged.filter((f) => ESLINT.test(f))),
  };
}

/** Whether the whole-project checks apply: any TypeScript change, deletions included. */
export function needsProjectChecks(changed) {
  return changed.some((f) => TYPESCRIPT.test(f));
}

/** `pnpm <args>` through the pnpm that launched this script (a JS entry or a native binary). */
function pnpm(args, cwd) {
  const exec = process.env.npm_execpath;
  if (!exec) {
    return Promise.resolve({
      code: 1,
      output: 'Run this hook through pnpm (`pnpm exec node scripts/hooks/preCommit.mjs`).',
    });
  }
  return /\.[cm]?js$/.test(exec)
    ? run(process.execPath, [exec, ...args], { cwd })
    : run(exec, args, { cwd });
}

/** The staged blob of `path`. */
const indexBlob = (path, cwd) => git(['show', `:${path}`], cwd);

const lines = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** prettier -l prints each unformatted path (or `(stdin)`) and exits 1; 2 is an error. */
async function checkPrettier({ paths, stdin }, root) {
  const bin = [PRETTIER_BIN(root), '-l'];
  const results = await Promise.all([
    ...batches(paths).map(async (batch) => {
      const res = await run(process.execPath, [...bin, ...batch], { cwd: root });
      return { ...res, files: res.code === 1 ? lines(res.output) : [] };
    }),
    ...stdin.map(async (path) => {
      const res = await run(process.execPath, [...bin, '--stdin-filepath', path], {
        cwd: root,
        input: indexBlob(path, root),
      });
      return { ...res, files: res.code === 1 ? [path] : [] };
    }),
  ]);
  const files = results.flatMap((r) => r.files);
  const errors = results.filter((r) => r.code > 1).map((r) => r.output.trim());
  if (!files.length && !errors.length) return null;
  return { name: 'prettier', output: [...files.map((f) => `  ${f}`), ...errors].join('\n') };
}

/**
 * A stdin run turns off typescript-eslint's single-run inference: in a CLI run it
 * builds the program from disk and lints the file's working copy, not the text
 * it is given.
 */
async function checkEslint({ paths, stdin }, root) {
  const bin = [ESLINT_BIN(root), '--no-warn-ignored'];
  const results = await Promise.all([
    ...batches(paths).map((batch) => run(process.execPath, [...bin, ...batch], { cwd: root })),
    ...stdin.map((path) =>
      run(process.execPath, [...bin, '--stdin', '--stdin-filename', path], {
        cwd: root,
        input: indexBlob(path, root),
        env: { TSESTREE_SINGLE_RUN: 'false' },
      }),
    ),
  ]);
  const failed = results.filter((r) => r.code !== 0);
  if (!failed.length) return null;
  return { name: 'eslint', output: failed.map((r) => r.output.trim()).join('\n') };
}

async function checkScript(script, root) {
  const res = await pnpm(['--silent', script], root);
  return res.code === 0 ? null : { name: `pnpm ${script}`, output: res.output.trim() };
}

/** What is checked: the staged paths, or with none HEAD's own (`fromHead`). */
function committing(root) {
  const list = (args) => ({
    changed: gitPaths([...args, '--name-only'], root),
    present: gitPaths([...args, '--name-only', '--diff-filter=ACMR'], root),
  });
  const staged = list(['diff', '--cached']);
  if (staged.changed.length) return { ...staged, fromHead: false };
  return { ...list(['diff-tree', '--root', '--no-commit-id', '-r', 'HEAD']), fromHead: true };
}

async function main() {
  const root = repoRoot();
  if (![PRETTIER_BIN(root), ESLINT_BIN(root)].every(existsSync)) {
    process.stderr.write(
      `\nCommit refused: ${root} has no installed node_modules to check it with. Run \`pnpm install\` there.\n`,
    );
    return 1;
  }
  const { changed, present, fromHead } = committing(root);
  const unstaged = gitPaths(['diff', '--name-only'], root);
  const plan = planChecks(present, unstaged);

  const failures = (
    await Promise.all([
      checkPrettier(plan.prettier, root),
      checkEslint(plan.eslint, root),
      ...(needsProjectChecks(changed)
        ? [checkScript('type-check', root), checkScript('lint:boundaries', root)]
        : []),
    ])
  ).filter(Boolean);

  if (!failures.length) return 0;
  const report = failures.map((f) => `✖ ${f.name}\n${f.output}`).join('\n\n');
  process.stderr.write(
    `\nCommit refused by the pre-commit check.${fromHead ? " Nothing is staged, so it checked HEAD's own files." : ''}\n\n${report}\n\n` +
      'Run `pnpm fix` for formatting and fixable lint, fix the rest by hand, stage, and commit again.\n',
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`Pre-commit check failed to run: ${err?.stack ?? err}\n`);
      process.exit(1);
    },
  );
}
