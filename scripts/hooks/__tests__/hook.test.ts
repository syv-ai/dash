import { afterEach, beforeEach, expect, it } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import pkg from '../../../package.json';

/** A repo with this one's hook, set up by its `prepare`, and a worktree of it that never saw an install. */
const HOOK_FILES = ['pre-commit', 'preCommit.mjs', 'files.mjs', 'fix.mjs'];
const here = path.resolve(__dirname, '../../..');
let root: string;
let repo: string;
let worktree: string;

// Run from inside a hook, git's own variables would point these commands at the outer repo.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
const commit = (...args: string[]) => {
  const res = spawnSync('git', ['commit', ...args], { cwd: worktree, env, encoding: 'utf8' });
  return { code: res.status, said: res.stderr };
};
/** Links the tools the check runs into the worktree's own node_modules. */
const installTools = () => {
  fs.mkdirSync(path.join(worktree, 'node_modules'));
  for (const tool of ['prettier', 'eslint'])
    fs.symlinkSync(
      path.join(here, 'node_modules', tool),
      path.join(worktree, 'node_modules', tool),
      'junction',
    );
};
const stage = (file: string, text: string) => {
  fs.writeFileSync(path.join(worktree, file), text);
  git(worktree, 'add', file);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-commit-hook-')));
  repo = path.join(root, 'repo');
  worktree = path.join(root, 'worktree');
  fs.mkdirSync(path.join(repo, 'scripts/hooks'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  fs.writeFileSync(path.join(repo, 'package.json'), '{ "private": true }\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  for (const file of HOOK_FILES)
    fs.copyFileSync(path.join(here, 'scripts/hooks', file), path.join(repo, 'scripts/hooks', file));
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  execSync(pkg.scripts.prepare, { cwd: repo, env });
  git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree);
});

afterEach(() => removeDir(root));

it('refuses a commit in a worktree with nothing installed, saying what to run', () => {
  stage('notes.md', '# Notes\n');
  const { code, said } = commit('-m', 'notes');
  expect(code).not.toBe(0);
  expect(said).toContain('pnpm install');
});

it('checks a commit in a worktree', () => {
  installTools();
  stage('notes.md', '#   Notes\n');
  const refused = commit('-m', 'notes');
  expect(refused.code).not.toBe(0);
  expect(refused.said).toContain('notes.md');
  expect(refused.said).not.toContain('HEAD');
  stage('notes.md', '# Notes\n');
  expect(commit('-m', 'notes').code).toBe(0);
});

it("checks HEAD's own files on an amend with nothing staged", () => {
  installTools();
  stage('notes.md', '#   Notes\n');
  git(worktree, 'commit', '-q', '--no-verify', '-m', 'notes');
  const { code, said } = commit('--amend', '--no-edit');
  expect(code).not.toBe(0);
  expect(said).toContain('notes.md');
  expect(said).toContain("HEAD's own files");
});

it("lets the fix it names repair HEAD's own files, whatever else is unstaged", () => {
  installTools();
  stage('notes.md', '#   Notes\n');
  git(worktree, 'commit', '-q', '--no-verify', '-m', 'notes');
  fs.writeFileSync(path.join(worktree, 'draft.md'), '# Draft\n');
  expect(commit('--amend', '--no-edit').said).toContain('pnpm fix');
  execFileSync(process.execPath, ['scripts/hooks/fix.mjs'], { cwd: worktree, env });
  git(worktree, 'add', 'notes.md');
  expect(commit('--amend', '--no-edit').code).toBe(0);
  expect(git(worktree, 'show', 'HEAD:notes.md')).toBe('# Notes');
});
