import { execFileSync } from 'child_process';
import { existsSync, readFileSync, statSync } from 'fs';
import * as path from 'path';

/**
 * Whether `dir` is a git checkout (`.git` a folder, or a worktree's file): the
 * one test of a git project. A folder inside a repository without its own
 * `.git` is a plain folder to Dash. A stat, no git spawned.
 */
export function hasGit(dir: string): boolean {
  return existsSync(path.join(dir, '.git'));
}

/**
 * Whether git run in `dir` would find a repository (`.git` in it or above),
 * checked before spawning git so a plain folder costs stats, not a failing git.
 * Ignores GIT_DIR and GIT_CEILING_DIRECTORIES, which Dash doesn't set.
 */
export function withinGitRepo(dir: string): boolean {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (hasGit(d)) return true;
    if (path.dirname(d) === d) return false;
  }
}

/** A checkout's git directory and the one its worktrees share (the same in a main checkout). */
export interface GitDirs {
  gitDir: string;
  commonDir: string;
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The git directories of the checkout `dir` is in, found as git finds them
 * (`.git` a folder, or a worktree's `gitdir:` file, then its `commondir`) but
 * by reading files, so a task switch spawns no git for them (perf deep-dive F3).
 * Null outside a repository, for a folder that is gone, a `.git` file git
 * couldn't read either, or a git folder without HEAD (a pruned worktree's).
 * Ignores GIT_DIR and GIT_COMMON_DIR, as `withinGitRepo` does.
 */
export function gitDirs(dir: string): GitDirs | null {
  const start = path.resolve(dir);
  if (!statSync(start, { throwIfNoEntry: false })?.isDirectory()) return null;
  for (let d = start; ; d = path.dirname(d)) {
    const dotGit = path.join(d, '.git');
    const stat = statSync(dotGit, { throwIfNoEntry: false });
    if (stat) {
      let gitDir = dotGit;
      if (!stat.isDirectory()) {
        const target = /^gitdir: (.+)/.exec(readOrNull(dotGit) ?? '')?.[1]?.trimEnd();
        if (!target) return null;
        gitDir = path.resolve(d, target);
      }
      // Close to git's is_git_directory: a pruned worktree's gitdir is gone,
      // where git fails and a write must not plant a stub; a `.git` folder
      // without HEAD git would walk past, so leave that to git too.
      if (!statSync(path.join(gitDir, 'HEAD'), { throwIfNoEntry: false })?.isFile()) return null;
      const common = readOrNull(path.join(gitDir, 'commondir'))?.trim();
      return { gitDir, commonDir: common ? path.resolve(gitDir, common) : gitDir };
    }
    if (path.dirname(d) === d) return null;
  }
}

const HEADS = 'refs/heads/';

/**
 * The branch checked out at `dir` as `git branch --show-current` names it
 * (null: a detached HEAD or a symref outside refs/heads), read from HEAD's
 * file. Undefined where the files can't tell and git must answer: no
 * repository found, a reftable repository (its HEAD names `.invalid`), or a
 * branch that is itself a symbolic ref. Unlike git, it doesn't refuse a
 * repository of "dubious ownership" (safe.directory): fine for a branch label.
 */
export function readHeadBranch(dir: string): string | null | undefined {
  const dirs = gitDirs(dir);
  const head = dirs && readOrNull(path.join(dirs.gitDir, 'HEAD'));
  if (!dirs || head === null) return undefined;
  const ref = /^ref:\s*(.+?)\s*$/.exec(head)?.[1];
  if (!ref) return /^(?:[0-9a-f]{40}|[0-9a-f]{64})\s*$/.test(head) ? null : undefined;
  if (!ref.startsWith(HEADS)) return null;
  const branch = ref.slice(HEADS.length);
  if (branch === '.invalid') return undefined;
  const loose = readOrNull(path.join(dirs.commonDir, ref));
  return loose?.startsWith('ref:') ? undefined : branch;
}

/** The main checkout of the git repository `dir` is in (a worktree's too), or null. */
export function mainCheckout(dir: string): string | null {
  if (!withinGitRepo(dir)) return null;
  try {
    const common = execFileSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    const abs = path.resolve(dir, common);
    return path.basename(abs) === '.git' ? path.dirname(abs) : null;
  } catch {
    return null;
  }
}

/** Git was asked about a folder that holds no repository; nothing was spawned. */
export class NotAGitRepoError extends Error {
  constructor(readonly cwd: string) {
    super(`Not a git repository: ${cwd}`);
    this.name = 'NotAGitRepoError';
  }
}
